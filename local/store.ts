/**
 * Usage store: every request read from Claude Code transcripts and GitHub
 * Copilot sessions, in SQLite.
 *
 *     const store = UsageStore.open();
 *     store.recordTranscripts(paths);
 *     store.recordCopilot(readSessions().sessions);
 *     store.tokenCounts("day", { from: "2026-11-01" });
 *     store.totals();
 *     store.close();
 *
 * Database: token-usage.db at the repository root, or the path in TOKEN_USAGE_DB
 * (or CLAUDE_TOKEN_DB, its older name). A file from an older version gets the
 * missing columns when it is opened.
 * Days are UTC; date ranges include both ends. Synthetic requests are never counted.
 * Nothing in the store leaves this machine.
 */
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { TOKEN_TYPES, type TokenCounts, type TokenType } from "../methods/tokens.ts";
import type { CopilotSession } from "./copilot.ts";
import { rowsFromTranscript, type UsageRow } from "./transcripts.ts";

export const DEFAULT_PATH = join(import.meta.dirname, "..", "token-usage.db");

export const TOOLS = ["claude-code", "copilot-cli", "copilot-vscode"] as const;
export type Tool = (typeof TOOLS)[number];

// Columns added since the first version. session_requests is null for a request.
// For a Copilot session known only by its total, the row holds one model's total
// and session_requests is the number of requests Copilot counted in it.
const ADDED_COLUMNS = {
  tool: "TEXT NOT NULL DEFAULT 'claude-code'",
  session_requests: "INTEGER",
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS usage (
    request_id                  TEXT PRIMARY KEY,
    session_id                  TEXT,
    timestamp                   TEXT,
    model                       TEXT,
    cwd                         TEXT,
    is_sidechain                INTEGER,
    input_tokens                INTEGER,
    output_tokens               INTEGER,
    cache_creation_input_tokens INTEGER,
    cache_read_input_tokens     INTEGER,
    transcript_path             TEXT
);
CREATE INDEX IF NOT EXISTS idx_usage_session ON usage(session_id);
CREATE INDEX IF NOT EXISTS idx_usage_ts ON usage(timestamp);
`;

const INSERT = `
INSERT INTO usage (
    request_id, session_id, timestamp, model, cwd, is_sidechain,
    input_tokens, output_tokens, cache_creation_input_tokens, cache_read_input_tokens,
    transcript_path, tool, session_requests
) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`;

// One request is streamed over several transcript lines sharing its request id;
// the token counts can grow between them, so keep the largest.
const UPSERT_REQUEST = `${INSERT}
ON CONFLICT(request_id) DO UPDATE SET
    input_tokens                = MAX(input_tokens, excluded.input_tokens),
    output_tokens               = MAX(output_tokens, excluded.output_tokens),
    cache_creation_input_tokens = MAX(cache_creation_input_tokens, excluded.cache_creation_input_tokens),
    cache_read_input_tokens     = MAX(cache_read_input_tokens, excluded.cache_read_input_tokens);
`;

// When a session is resumed, its new total replaces the old one as a whole.
const UPSERT_TOTAL = `${INSERT}
ON CONFLICT(request_id) DO UPDATE SET
    timestamp                   = excluded.timestamp,
    session_requests            = excluded.session_requests,
    input_tokens                = excluded.input_tokens,
    output_tokens               = excluded.output_tokens,
    cache_creation_input_tokens = excluded.cache_creation_input_tokens,
    cache_read_input_tokens     = excluded.cache_read_input_tokens
WHERE excluded.timestamp >= timestamp;
`;

/** Column holding each token type. */
export const COLUMNS: Record<TokenType, string> = {
  input: "input_tokens",
  output: "output_tokens",
  cache_write: "cache_creation_input_tokens",
  cache_read: "cache_read_input_tokens",
};

const GROUP_BY = { total: "'total'", day: "substr(timestamp, 1, 10)", model: "model", tool: "tool" };
export type GroupBy = keyof typeof GROUP_BY;
export const GROUPS = Object.keys(GROUP_BY) as GroupBy[];

const REQUESTS = "SUM(COALESCE(session_requests, 1)) AS requests";

export type DateRange = { from?: string; to?: string };
export type Filter = DateRange & { tool?: Tool };

/** True if any of the days is in the range. */
export const inRange = (days: string[], { from, to }: DateRange) =>
  (!from && !to) || days.some((d) => (!from || d >= from) && (!to || d <= to));

export type ModelCounts = TokenCounts & { requests: number };
/** { group: { model: counts } } */
export type GroupedCounts = Record<string, Record<string, ModelCounts>>;
export type Totals = { requests: number; sessions: number; first_day: string | null; last_day: string | null };

export class UsageStore {
  readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  /** Open (and create if needed) the store at path, TOKEN_USAGE_DB, CLAUDE_TOKEN_DB, or DEFAULT_PATH. */
  static open(path?: string): UsageStore {
    let p = path ?? (process.env.TOKEN_USAGE_DB || process.env.CLAUDE_TOKEN_DB || DEFAULT_PATH);
    if (p.startsWith("~/")) p = join(homedir(), p.slice(2));
    if (p !== ":memory:") mkdirSync(dirname(resolve(p)), { recursive: true });
    const db = new DatabaseSync(p, { timeout: 10_000 });
    const store = new UsageStore(db);
    store.migrate();
    return store;
  }

  /** Create the table or add its missing columns. Safe when several processes open the file at once. */
  private migrate(): void {
    const missing = () => {
      const present = this.db.prepare("SELECT name FROM pragma_table_info('usage')").all().map((c) => c.name);
      return Object.entries(ADDED_COLUMNS).filter(([name]) => !present.includes(name));
    };
    if (!missing().length) return;
    this.transaction(() => {
      this.db.exec(SCHEMA);
      // Look again: another process may have added them while this one waited for the lock.
      for (const [name, type] of missing()) this.db.exec(`ALTER TABLE usage ADD COLUMN ${name} ${type}`);
    });
  }

  /** Run fn in a transaction that takes the write lock first, so it waits for other writers instead of failing. */
  private transaction(fn: () => void): void {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      fn();
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  close(): void {
    this.db.close();
  }

  /**
   * Record the requests in these transcripts; return how many usage lines were read.
   * Throws if a transcript cannot be opened. Lines that are not valid JSON,
   * not from the assistant, or carry no usage are skipped.
   */
  recordTranscripts(paths: Iterable<string>): number {
    const insert = this.inserter();
    let n = 0;
    for (const path of paths) {
      const rows = rowsFromTranscript(path);
      this.transaction(() => {
        for (const r of rows) insert(r, path, "claude-code", null);
      });
      n += rows.length;
    }
    return n;
  }

  /** Record Copilot sessions. A session never keeps both its requests and its total. */
  recordCopilot(sessions: CopilotSession[]): void {
    const insert = this.inserter();
    this.transaction(() => {
      for (const s of sessions) {
        for (const r of s.rows) insert(r, s.path, r.tool, r.sessionRequests);
      }
      this.db.exec(
        "DELETE FROM usage WHERE session_requests IS NOT NULL AND session_id IN " +
          "(SELECT session_id FROM usage WHERE session_requests IS NULL)",
      );
    });
  }

  /** Rows with no tokens at all are not stored. */
  private inserter() {
    const request = this.db.prepare(UPSERT_REQUEST);
    const total = this.db.prepare(UPSERT_TOTAL);
    return (r: UsageRow, path: string, tool: Tool, sessionRequests: number | null): void => {
      if (!TOKEN_TYPES.some((t) => r.tokens[t])) return;
      (sessionRequests === null ? request : total).run(
        r.requestId, r.sessionId, r.timestamp, r.model, r.cwd, r.isSidechain ? 1 : 0,
        r.tokens.input, r.tokens.output, r.tokens.cache_write, r.tokens.cache_read,
        path, tool, sessionRequests,
      );
    };
  }

  /** Token counts and request count per group and model. */
  tokenCounts(by: GroupBy = "total", filter: Filter = {}): GroupedCounts {
    const sums = TOKEN_TYPES.map((t) => `SUM(${COLUMNS[t]}) AS ${t}`).join(", ");
    const [where, params] = whereClause(filter);
    const sql =
      `SELECT ${GROUP_BY[by]} AS g, model, ${sums}, ${REQUESTS} FROM usage ${where} ` +
      "GROUP BY g, model ORDER BY g, model";
    const groups: GroupedCounts = {};
    for (const row of this.db.prepare(sql).all(...params) as Record<string, string | number | null>[]) {
      const g = String(row.g ?? "?");
      const counts = { requests: Number(row.requests) } as ModelCounts;
      for (const t of TOKEN_TYPES) counts[t] = Number(row[t] ?? 0);
      (groups[g] ??= {})[String(row.model ?? "?")] = counts;
    }
    return groups;
  }

  /** Requests, sessions, first and last day; days are null when there are no requests. */
  totals(filter: Filter = {}): Totals {
    const [where, params] = whereClause(filter);
    const sql =
      `SELECT ${REQUESTS}, COUNT(DISTINCT session_id) AS sessions, ` +
      `MIN(substr(timestamp, 1, 10)) AS first_day, MAX(substr(timestamp, 1, 10)) AS last_day FROM usage ${where}`;
    const r = this.db.prepare(sql).get(...params) as Record<string, string | number | null>;
    return {
      requests: Number(r.requests),
      sessions: Number(r.sessions),
      first_day: (r.first_day as string | null) ?? null,
      last_day: (r.last_day as string | null) ?? null,
    };
  }

  /** How many sessions are stored as a total instead of one row per request. */
  sessionsWithTotalsOnly(filter: Filter = {}): number {
    const [where, params] = whereClause(filter);
    const sql = `SELECT COUNT(DISTINCT session_id) AS n FROM usage ${where} AND session_requests IS NOT NULL`;
    return Number(this.db.prepare(sql).get(...params)!.n);
  }

  /** Every stored row, oldest first. */
  requests(): Record<string, unknown>[] {
    return this.db.prepare("SELECT * FROM usage ORDER BY timestamp").all() as Record<string, unknown>[];
  }
}

function whereClause(filter: Filter): [string, string[]] {
  const clauses = ["model != '<synthetic>'"];
  const params: string[] = [];
  if (filter.from) {
    clauses.push("substr(timestamp, 1, 10) >= ?");
    params.push(filter.from);
  }
  if (filter.to) {
    clauses.push("substr(timestamp, 1, 10) <= ?");
    params.push(filter.to);
  }
  if (filter.tool) {
    clauses.push("tool = ?");
    params.push(filter.tool);
  }
  return ["WHERE " + clauses.join(" AND "), params];
}
