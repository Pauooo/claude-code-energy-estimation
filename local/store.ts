/**
 * Usage store: every request read from Claude Code transcripts, in SQLite.
 *
 *     const store = UsageStore.open();
 *     store.recordTranscripts(paths);
 *     store.tokenCounts("day", { from: "2026-11-01" });
 *     store.totals();
 *     store.close();
 *
 * Database: token-usage.db at the repository root, or the path in CLAUDE_TOKEN_DB.
 * The schema is the one the Python tool used, so an existing file keeps working.
 * Days are UTC; date ranges include both ends. Synthetic requests are never counted.
 * Nothing in the store leaves this machine.
 */
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { TOKEN_TYPES, type TokenCounts, type TokenType } from "../methods/tokens.ts";
import { rowsFromTranscript, type UsageRow } from "./transcripts.ts";

export const DEFAULT_PATH = join(import.meta.dirname, "..", "token-usage.db");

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

// One request is streamed over several transcript lines sharing its request id;
// the token counts can grow between them, so keep the largest.
const UPSERT = `
INSERT INTO usage VALUES (?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(request_id) DO UPDATE SET
    input_tokens                = MAX(input_tokens, excluded.input_tokens),
    output_tokens               = MAX(output_tokens, excluded.output_tokens),
    cache_creation_input_tokens = MAX(cache_creation_input_tokens, excluded.cache_creation_input_tokens),
    cache_read_input_tokens     = MAX(cache_read_input_tokens, excluded.cache_read_input_tokens);
`;

/** Column holding each token type. */
export const COLUMNS: Record<TokenType, string> = {
  input: "input_tokens",
  output: "output_tokens",
  cache_write: "cache_creation_input_tokens",
  cache_read: "cache_read_input_tokens",
};

export type GroupBy = "total" | "day" | "model";
const GROUP_BY: Record<GroupBy, string> = { total: "'total'", day: "substr(timestamp, 1, 10)", model: "model" };

export type DateRange = { from?: string; to?: string };
export type ModelCounts = TokenCounts & { requests: number };
/** { group: { model: counts } } */
export type GroupedCounts = Record<string, Record<string, ModelCounts>>;
export type Totals = { requests: number; sessions: number; first_day: string | null; last_day: string | null };

export class UsageStore {
  readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  /** Open (and create if needed) the store at path, CLAUDE_TOKEN_DB, or DEFAULT_PATH. */
  static open(path?: string): UsageStore {
    let p = path ?? process.env.CLAUDE_TOKEN_DB ?? DEFAULT_PATH;
    if (p.startsWith("~/")) p = join(homedir(), p.slice(2));
    if (p !== ":memory:") mkdirSync(dirname(resolve(p)), { recursive: true });
    const db = new DatabaseSync(p, { timeout: 10_000 });
    db.exec(SCHEMA);
    return new UsageStore(db);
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
    const insert = this.db.prepare(UPSERT);
    let n = 0;
    for (const path of paths) {
      const rows: UsageRow[] = rowsFromTranscript(path);
      this.db.exec("BEGIN");
      try {
        for (const r of rows) {
          insert.run(
            r.requestId, r.sessionId, r.timestamp, r.model, r.cwd, r.isSidechain ? 1 : 0,
            r.tokens.input, r.tokens.output, r.tokens.cache_write, r.tokens.cache_read, path,
          );
        }
        this.db.exec("COMMIT");
      } catch (e) {
        this.db.exec("ROLLBACK");
        throw e;
      }
      n += rows.length;
    }
    return n;
  }

  /** Token counts and request count per group and model. */
  tokenCounts(by: GroupBy = "total", range: DateRange = {}): GroupedCounts {
    const sums = TOKEN_TYPES.map((t) => `SUM(${COLUMNS[t]}) AS ${t}`).join(", ");
    const [where, params] = whereClause(range);
    const sql =
      `SELECT ${GROUP_BY[by]} AS g, model, ${sums}, COUNT(*) AS requests FROM usage ${where} ` +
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
  totals(range: DateRange = {}): Totals {
    const [where, params] = whereClause(range);
    const sql =
      "SELECT COUNT(*) AS requests, COUNT(DISTINCT session_id) AS sessions, " +
      `MIN(substr(timestamp, 1, 10)) AS first_day, MAX(substr(timestamp, 1, 10)) AS last_day FROM usage ${where}`;
    const r = this.db.prepare(sql).get(...params) as Record<string, string | number | null>;
    return {
      requests: Number(r.requests),
      sessions: Number(r.sessions),
      first_day: (r.first_day as string | null) ?? null,
      last_day: (r.last_day as string | null) ?? null,
    };
  }

  /** Every stored request (synthetic ones included), oldest first. */
  requests(): Record<string, unknown>[] {
    return this.db.prepare("SELECT * FROM usage ORDER BY timestamp").all() as Record<string, unknown>[];
  }
}

function whereClause(range: DateRange): [string, string[]] {
  const clauses = ["model != '<synthetic>'"];
  const params: string[] = [];
  if (range.from) {
    clauses.push("substr(timestamp, 1, 10) >= ?");
    params.push(range.from);
  }
  if (range.to) {
    clauses.push("substr(timestamp, 1, 10) <= ?");
    params.push(range.to);
  }
  return ["WHERE " + clauses.join(" AND "), params];
}
