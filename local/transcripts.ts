/** Reading Claude Code transcripts: one JSON entry per line, under ~/.claude/projects/. */
import { existsSync, globSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, parse } from "node:path";
import type { TokenCounts } from "../methods/tokens.ts";

export const PROJECTS_DIR = join(homedir(), ".claude", "projects");

export type UsageRow = {
  requestId: string;
  sessionId: string | null;
  timestamp: string | null;
  model: string | null;
  cwd: string | null;
  isSidechain: boolean;
  tokens: TokenCounts;
};

type Entry = {
  type?: string;
  requestId?: string;
  sessionId?: string;
  timestamp?: string;
  cwd?: string;
  isSidechain?: boolean;
  message?: { id?: string; model?: string; usage?: Record<string, number | null> };
};

/** The requests in one transcript. Throws if the file cannot be read. */
export function rowsFromTranscript(path: string): UsageRow[] {
  const rows: UsageRow[] = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    let entry: Entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!entry || typeof entry !== "object" || entry.type !== "assistant") continue;
    const msg = entry.message ?? {};
    const usage = msg.usage;
    const requestId = entry.requestId || msg.id;
    if (!usage || !requestId) continue;
    rows.push({
      requestId,
      sessionId: entry.sessionId ?? null,
      timestamp: entry.timestamp ?? null,
      model: msg.model ?? null,
      cwd: entry.cwd ?? null,
      isSidechain: Boolean(entry.isSidechain),
      tokens: {
        input: usage.input_tokens ?? 0,
        output: usage.output_tokens ?? 0,
        cache_write: usage.cache_creation_input_tokens ?? 0,
        cache_read: usage.cache_read_input_tokens ?? 0,
      },
    });
  }
  return rows;
}

/** Every transcript under the projects folder, subagent transcripts included. */
export function allTranscripts(dir = PROJECTS_DIR): string[] {
  return globSync("**/*.jsonl", { cwd: dir }).map((p) => join(dir, p));
}

/** The transcripts a hook payload points to, plus subagent transcripts stored beside them. */
export function hookTranscripts(payload: { transcript_path?: string; agent_transcript_path?: string }): string[] {
  const expand = (p: string) => (p.startsWith("~/") ? join(homedir(), p.slice(2)) : p);
  const paths = new Set(
    [payload.transcript_path, payload.agent_transcript_path].filter((p): p is string => !!p).map(expand),
  );
  for (const p of [...paths]) {
    const { dir, name } = parse(p);
    const subagents = join(dir, name, "subagents");
    if (existsSync(subagents)) for (const s of globSync("*.jsonl", { cwd: subagents })) paths.add(join(subagents, s));
  }
  return [...paths].filter((p) => existsSync(p) && statSync(p).isFile());
}
