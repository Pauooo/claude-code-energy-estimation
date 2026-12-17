/**
 * Reading GitHub Copilot sessions (Copilot CLI, and Copilot in VS Code since it
 * runs on the same engine): one JSON event per line in
 * ~/.copilot/session-state/<id>/events.jsonl, or under $COPILOT_HOME.
 * Also counts the VS Code chats of the older engine, which cannot be estimated.
 */
import { globSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { TOKEN_TYPES } from "../methods/tokens.ts";
import type { Tool } from "./store.ts";
import type { UsageRow } from "./transcripts.ts";

/** One request, or one model's total over a session. */
export type CopilotRow = UsageRow & {
  tool: Tool;
  sessionRequests: number | null; // null for a request; for a session total, how many requests Copilot counted
};

export type CopilotSession = {
  id: string;
  tool: Tool;
  path: string;
  kind: "records" | "totals" | "no tokens";
  days: string[]; // UTC days with messages
  rows: CopilotRow[];
};

type Usage = {
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  initiator?: string;
  apiCallId?: string;
  accounting?: { sourceSessionId?: string; usageId?: string };
};
type Event = {
  type?: string;
  id?: string;
  timestamp?: string;
  data?: {
    context?: { cwd?: string };
    usage?: Usage;
    modelMetrics?: Record<string, { usage?: Usage; requests?: { count?: number } } | null>;
  };
};

export const copilotDir = () => process.env.COPILOT_HOME || join(homedir(), ".copilot");

const isMissing = (e: unknown) => ["ENOENT", "ENOTDIR"].includes((e as NodeJS.ErrnoException).code ?? "");
const count = (v: unknown) => (typeof v === "number" && v > 0 ? v : 0);
const text = (v: unknown) => (typeof v === "string" && v ? v : undefined);

/** The time as an ISO string in UTC, or undefined if it is not a date. */
function isoTime(v: unknown): string | undefined {
  const d = new Date(typeof v === "string" || typeof v === "number" ? v : NaN);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

/** The JSON objects of a file with one per line; other lines are skipped. */
function jsonLines<T>(path: string): T[] {
  return readFileSync(path, "utf8").split("\n").flatMap((line) => {
    try {
      const v = JSON.parse(line);
      return v && typeof v === "object" ? [v] : [];
    } catch {
      return [];
    }
  });
}

/** Copilot counts cached tokens inside inputTokens, and reasoning tokens inside outputTokens. */
function tokensOf(u: Usage) {
  const cache_read = count(u.cacheReadTokens);
  const cache_write = count(u.cacheWriteTokens);
  return { input: Math.max(0, count(u.inputTokens) - cache_read - cache_write), output: count(u.outputTokens), cache_write, cache_read };
}

const hasTokens = (r: CopilotRow) => TOKEN_TYPES.some((t) => r.tokens[t] > 0);

/** VS Code names itself in the session's workspace.yaml. */
function toolOf(sessionDir: string): Tool {
  try {
    const yaml = readFileSync(join(sessionDir, "workspace.yaml"), "utf8");
    return /^client_name:[ \t]*(["']?)vscode-agent-host\1[ \t\r]*$/m.test(yaml) ? "copilot-vscode" : "copilot-cli";
  } catch {
    return "copilot-cli";
  }
}

function readSession(root: string, id: string, known: Set<string>): CopilotSession {
  const path = join(root, id, "events.jsonl");
  const events = jsonLines<Event>(path);
  const tool = toolOf(join(root, id));
  const cwd = text(events.find((e) => e.type === "session.start")?.data?.context?.cwd) ?? null;

  const records: CopilotRow[] = [];
  let totals: CopilotRow[] = [];
  const days = new Set<string>();
  for (const e of events) {
    const timestamp = isoTime(e.timestamp);
    if (!timestamp) continue;
    if (e.type === "user.message" || e.type === "assistant.message") days.add(timestamp.slice(0, 10));
    if (e.type === "session.usage_record" && e.data?.usage) {
      const u = e.data.usage;
      const requestId = text(u.accounting?.usageId) ?? text(u.apiCallId) ?? text(e.id);
      if (!requestId) continue;
      // A forked session repeats the records of the session it came from: keep them with that session.
      const sessionId = text(u.accounting?.sourceSessionId) ?? id;
      records.push({
        requestId: `copilot:${requestId}`, sessionId, timestamp, model: text(u.model) ?? "unknown", cwd,
        isSidechain: u.initiator === "sub-agent", tokens: tokensOf(u),
        tool: sessionId !== id && known.has(sessionId) ? toolOf(join(root, sessionId)) : tool,
        sessionRequests: null,
      });
    }
    if (e.type === "session.shutdown") {
      // Totals run from the start of the session, so the last shutdown replaces earlier ones.
      const rows = Object.entries(e.data?.modelMetrics ?? {}).map(([model, m]): CopilotRow => ({
        requestId: `copilot-total:${id}:${model}`, sessionId: id, timestamp, model, cwd,
        isSidechain: false, tokens: tokensOf(m?.usage ?? {}), tool, sessionRequests: count(m?.requests?.count) || 1,
      })).filter(hasTokens);
      if (rows.length) totals = rows;
    }
  }
  const used = records.filter(hasTokens);
  const kind = used.length ? "records" : totals.length ? "totals" : "no tokens";
  return { id, tool, path, kind, days: [...days], rows: used.length ? used : totals };
}

/**
 * Every Copilot session with a message or with tokens, and how many could not
 * be read. A missing folder gives no sessions.
 */
export function readSessions(dir = copilotDir()): { sessions: CopilotSession[]; unreadable: number } {
  const root = join(dir, "session-state");
  let ids: string[];
  try {
    ids = readdirSync(root).sort();
  } catch (e) {
    if (isMissing(e)) return { sessions: [], unreadable: 0 };
    throw e;
  }
  const known = new Set(ids);
  const sessions: CopilotSession[] = [];
  let unreadable = 0;
  for (const id of ids) {
    try {
      const s = readSession(root, id, known);
      if (s.rows.length || s.days.length) sessions.push(s);
    } catch (e) {
      if (!isMissing(e)) unreadable++; // a session without events.jsonl was never used
    }
  }
  return { sessions, unreadable };
}

export function vscodeUserDir(platform = process.platform): string {
  if (platform === "win32") return join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "Code", "User");
  if (platform === "darwin") return join(homedir(), "Library", "Application Support", "Code", "User");
  return join(homedir(), ".config", "Code", "User");
}

type ChatRequest = { timestamp?: number } | null;
type Chat = { creationDate?: number; requests?: ChatRequest[] };
type ChatEntry = { kind: 0; v?: Chat } | { kind: 2; k?: unknown[]; v?: ChatRequest[] };

/** A chat file: one JSON object, or a journal that sets it (kind 0) and then appends requests (kind 2). */
function readChat(path: string): Chat {
  if (path.endsWith(".json")) return JSON.parse(readFileSync(path, "utf8")) ?? {};
  let chat: Chat = {};
  let requests: ChatRequest[] = [];
  for (const e of jsonLines<ChatEntry>(path)) {
    if (e.kind === 0) {
      chat = e.v ?? {};
      requests = [...(chat.requests ?? [])];
    } else if (e.kind === 2 && e.k?.length === 1 && e.k[0] === "requests") {
      requests.push(...(e.v ?? []));
    }
  }
  return { ...chat, requests };
}

/** For each non-empty VS Code chat of the older engine, the UTC days of its requests. */
export function olderVscodeChats(userDir = vscodeUserDir()): string[][] {
  const files = globSync(
    ["workspaceStorage/*/chatSessions/*.{json,jsonl}", "globalStorage/emptyWindowChatSessions/*.{json,jsonl}"],
    { cwd: userDir },
  );
  return files.flatMap((f) => {
    try {
      const { creationDate, requests } = readChat(join(userDir, f));
      if (!requests?.length) return [];
      const days = requests.map((r) => isoTime(r?.timestamp ?? creationDate)?.slice(0, 10));
      return [[...new Set(days.filter((d) => d !== undefined))]];
    } catch {
      return [];
    }
  });
}
