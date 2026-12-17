import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, test } from "node:test";
import { olderVscodeChats, readSessions, vscodeUserDir } from "../local/copilot.ts";
import { UsageStore } from "../local/store.ts";

const CLI = join(import.meta.dirname, "..", "local", "cli.ts");

// Every test runs against an invented home folder, never the real one.
let home: string;
let store: UsageStore;
const copilot = () => join(home, ".copilot");
const userDir = () => join(home, relative(homedir(), vscodeUserDir("linux")));

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "copilot-"));
  store = UsageStore.open(":memory:");
});
afterEach(() => {
  store.close();
  rmSync(home, { recursive: true, force: true });
});

type Line = string | object;
const at = (day: string) => `${day}T10:00:00.000Z`;
const write = (path: string, lines: Line[]) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n"));
};

function session(id: string, lines: Line[], yaml?: string) {
  const dir = join(copilot(), "session-state", id);
  write(join(dir, "events.jsonl"), lines);
  if (yaml !== undefined) writeFileSync(join(dir, "workspace.yaml"), yaml);
}
const VSCODE = "id: x\nclient_name: vscode-agent-host\n";

const message = (day: string) => ({ type: "assistant.message", timestamp: at(day), data: {} });
function usage(usageId: string | undefined, { day = "2026-11-03", source = "s1", model = "gpt-6-luna", input = 100, output = 10, read = 60, write = 30, ...rest } = {}) {
  return {
    type: "session.usage_record",
    id: "event-1",
    timestamp: at(day),
    data: {
      usage: {
        model, inputTokens: input, outputTokens: output, cacheReadTokens: read, cacheWriteTokens: write, reasoningTokens: 7,
        accounting: { sourceSessionId: source, usageId }, ...rest,
      },
    },
  };
}
const shutdown = (day: string, models: Record<string, [input: number, output: number, read: number, requests: number]>) => ({
  type: "session.shutdown",
  timestamp: at(day),
  data: {
    modelMetrics: Object.fromEntries(
      Object.entries(models).map(([m, [inputTokens, outputTokens, cacheReadTokens, count]]) => [
        m, { usage: { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens: 0 }, requests: { count } },
      ]),
    ),
  },
});

const sync = () => store.recordCopilot(readSessions(copilot()).sessions);
const counts = () => store.tokenCounts().total;

test("a missing Copilot folder gives no sessions", () => {
  assert.deepEqual(readSessions(copilot()), { sessions: [], unreadable: 0 });
});

test("cached tokens are taken out of the input, and reasoning tokens are not added", () => {
  session("s1", [{ type: "session.start", timestamp: at("2026-11-03"), data: { context: { cwd: "/work/demo" } } }, usage("u1")]);
  sync();
  assert.deepEqual(counts(), { "gpt-6-luna": { input: 10, output: 10, cache_write: 30, cache_read: 60, requests: 1 } });
  const [row] = store.requests();
  assert.equal(row.request_id, "copilot:u1");
  assert.equal(row.cwd, "/work/demo");
});

test("input never goes below zero", () => {
  session("s1", [usage("u1", { input: 50 })]);
  sync();
  assert.equal(counts()["gpt-6-luna"].input, 0);
});

test("a record without a usage id uses its call id, then its event id", () => {
  session("s1", [usage(undefined, { apiCallId: "call-1" } as object), usage(undefined)]);
  sync();
  assert.deepEqual(store.requests().map((r) => r.request_id).sort(), ["copilot:call-1", "copilot:event-1"]);
});

test("importing again counts nothing twice", () => {
  session("s1", [usage("u1"), usage("u2")]);
  session("s2", [shutdown("2026-11-04", { "claude-sonnet-4.6": [100, 5, 80, 3] })]);
  sync();
  const before = counts();
  sync();
  assert.deepEqual(counts(), before);
  assert.deepEqual(store.totals(), { requests: 5, sessions: 2, first_day: "2026-11-03", last_day: "2026-11-04" });
});

test("records repeated by a forked session count once, for the session they came from", () => {
  session("a-fork", [usage("u1"), usage("u2", { source: "a-fork" })], "client_name: other\n");
  session("s1", [usage("u1")], VSCODE);
  sync();
  assert.deepEqual(store.requests().map((r) => [r.request_id, r.session_id, r.tool]).sort(), [
    ["copilot:u1", "s1", "copilot-vscode"],
    ["copilot:u2", "a-fork", "copilot-cli"],
  ]);
});

test("a fork that is read after its source, or outlives it, leaves the source's tool alone", () => {
  session("s1", [usage("u1", { initiator: "sub-agent" } as object)], VSCODE);
  session("z-fork", [usage("u1", { initiator: "sub-agent" } as object)], "client_name: other\n");
  const tools = readSessions(copilot()).sessions.flatMap((s) => s.rows.map((r) => r.tool));
  assert.deepEqual(tools, ["copilot-vscode", "copilot-vscode"]);
  sync();
  rmSync(join(copilot(), "session-state", "s1"), { recursive: true });
  sync();
  assert.deepEqual(store.requests().map((r) => [r.tool, r.is_sidechain]), [["copilot-vscode", 1]]);
});

test("a later total replaces the whole earlier one, and an older one changes nothing", () => {
  const first = shutdown("2026-11-03", { m: [1000, 5, 0, 3] });
  const second = shutdown("2026-11-05", { m: [1100, 6, 0, 4] });
  second.data.modelMetrics.m.usage.cacheWriteTokens = 950;
  for (const s of [first, second, first]) {
    session("s1", [s]);
    sync();
  }
  assert.deepEqual(store.tokenCounts("day"), {
    "2026-11-05": { m: { input: 150, output: 6, cache_write: 950, cache_read: 0, requests: 4 } },
  });
});

test("without records, the last shutdown gives one total per model", () => {
  session("s1", [
    shutdown("2026-11-03", { "claude-sonnet-4.6": [100, 5, 80, 3] }),
    shutdown("2026-11-05", { "claude-sonnet-4.6": [300, 15, 200, 8], "claude-opus-4.6": [50, 2, 0, 1] }),
  ]);
  sync();
  assert.deepEqual(counts(), {
    "claude-opus-4.6": { input: 50, output: 2, cache_write: 0, cache_read: 0, requests: 1 },
    "claude-sonnet-4.6": { input: 100, output: 15, cache_write: 0, cache_read: 200, requests: 8 },
  });
  assert.deepEqual(Object.keys(store.tokenCounts("day")), ["2026-11-05"]);
  assert.equal(store.sessionsWithTotalsOnly(), 1);
  assert.equal(store.sessionsWithTotalsOnly({ to: "2026-11-04" }), 0);
});

test("a total that grew replaces the stored one and moves to its new day", () => {
  session("s1", [shutdown("2026-11-03", { m: [100, 5, 80, 3] })]);
  sync();
  session("s1", [shutdown("2026-11-03", { m: [100, 5, 80, 3] }), shutdown("2026-11-06", { m: [300, 15, 200, 8] })]);
  sync();
  assert.deepEqual(store.tokenCounts("day"), {
    "2026-11-06": { m: { input: 100, output: 15, cache_write: 0, cache_read: 200, requests: 8 } },
  });
});

test("records replace the total of the same session, and the total does not come back", () => {
  const total = shutdown("2026-11-03", { m: [100, 5, 80, 3] });
  session("s1", [total]);
  sync();
  session("s1", [total, usage("u1")]);
  sync();
  assert.deepEqual(Object.keys(counts()), ["gpt-6-luna"]);
  assert.equal(store.sessionsWithTotalsOnly(), 0);
  session("s1", [total]); // the records are gone from the file
  sync();
  assert.deepEqual(Object.keys(counts()), ["gpt-6-luna"]);
});

test("malformed lines, values and sessions do not stop the others", () => {
  session("s1", [
    "not json", "null", "", { type: "session.usage_record" },
    { type: "session.shutdown", timestamp: at("2026-11-03"), data: { modelMetrics: { m: null } } },
    { ...usage("no-date"), timestamp: "soon" },
    usage("u1", { model: { odd: true }, input: "many" } as object),
  ]);
  mkdirSync(join(copilot(), "session-state", "s2", "events.jsonl"), { recursive: true }); // cannot be read as a file
  mkdirSync(join(copilot(), "session-state", "s3"));
  session("s4", [usage("u2", { source: "s4" })]);
  const { sessions, unreadable } = readSessions(copilot());
  assert.deepEqual(sessions.map((s) => s.id), ["s1", "s4"]);
  assert.equal(unreadable, 1);
  store.recordCopilot(sessions);
  assert.deepEqual(Object.keys(counts()).sort(), ["gpt-6-luna", "unknown"]);
});

test("requests without tokens are not stored", () => {
  session("s1", [usage("u1", { input: 0, output: 0, read: 0, write: 0 }), message("2026-11-03")]);
  const { sessions } = readSessions(copilot());
  assert.equal(sessions[0].kind, "no tokens");
  store.recordCopilot(sessions);
  assert.equal(store.requests().length, 0);
});

test("only a top-level client_name of VS Code marks a session as VS Code", () => {
  const yamls = { a: VSCODE, b: "other:\n  client_name: vscode-agent-host\n", c: "client_name: vscode-agent-host-2\n", d: "client_name:\nvscode-agent-host\n", e: undefined, f: "client_name: 'vscode-agent-host'\r\n" };
  for (const [id, yaml] of Object.entries(yamls)) session(id, [usage(id, { source: id })], yaml);
  const tools = Object.fromEntries(readSessions(copilot()).sessions.map((s) => [s.id, s.tool]));
  assert.deepEqual(tools, {
    a: "copilot-vscode", b: "copilot-cli", c: "copilot-cli", d: "copilot-cli", e: "copilot-cli", f: "copilot-vscode",
  });
});

test("finds VS Code's older chats that have a request, with the days of their requests", () => {
  const ms = (day: string) => Date.parse(at(day));
  const chats = join(userDir(), "workspaceStorage", "w1", "chatSessions");
  write(join(chats, "a.json"), [{ requests: [{ timestamp: ms("2026-11-01") }, { timestamp: ms("2026-11-02") }] }]);
  write(join(chats, "empty.json"), [{ creationDate: ms("2026-11-01"), requests: [] }]);
  write(join(chats, "bad.json"), ["{"]);
  write(join(chats, "b.jsonl"), [
    { kind: 0, v: { creationDate: ms("2026-11-05"), requests: [] } },
    { kind: 1, k: ["requests", 0, "result"], v: {} },
    { kind: 2, k: ["requests"], v: [{}] }, // no timestamp: the chat's own date
    "cut off",
  ]);
  write(join(userDir(), "globalStorage", "emptyWindowChatSessions", "c.jsonl"), [{ kind: 0, v: { requests: [{ timestamp: ms("2026-11-09") }] } }]);
  assert.deepEqual(olderVscodeChats(userDir()).sort(), [["2026-11-01", "2026-11-02"], ["2026-11-05"], ["2026-11-09"]]);
  assert.deepEqual(olderVscodeChats(join(home, "nowhere")), []);
});

// The command line, with every folder it reads inside the invented home.
const env = (extra: Record<string, string> = {}) => ({
  PATH: process.env.PATH, HOME: home, USERPROFILE: home, APPDATA: join(home, "AppData", "Roaming"),
  TOKEN_USAGE_DB: join(home, "usage.db"), ...extra,
});
function cli(args: string[], { input = "", ...extra }: Record<string, string> = {}) {
  const r = spawnSync(process.execPath, [CLI, ...args], { env: env(extra), cwd: home, encoding: "utf8", input });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
const chatFile = (name: string, day: string) =>
  write(join(home, relative(homedir(), vscodeUserDir()), "workspaceStorage", "w", "chatSessions", `${name}.json`), [
    { requests: [{ timestamp: Date.parse(at(day)) }] },
  ]);
const claudeTranscript = () =>
  write(join(home, ".claude", "projects", "p", "t.jsonl"), [
    { type: "assistant", requestId: "r1", sessionId: "c1", timestamp: at("2026-11-03"), message: { model: "claude-opus-4-5", usage: { input_tokens: 1000 } } },
  ]);

function copilotHome() {
  session("s1", [usage("u1", { day: "2026-11-03" })], VSCODE);
  session("s2", [shutdown("2026-11-05", { "claude-sonnet-4.6": [100, 5, 80, 3] })]);
  session("s3", [message("2026-11-07")]);
  chatFile("a", "2026-11-03");
  chatFile("b", "2026-11-09");
}

test("report imports Copilot by itself and never mentions Claude Code to a Copilot-only user", () => {
  copilotHome();
  const report = cli(["report"]);
  assert.equal(report.code, 0, report.err);
  assert.match(report.out, /input: 30  output: 15  cache_write: 30  cache_read: 140/);
  assert.match(report.out, /by tool[\s\S]*GitHub Copilot CLI[\s\S]*GitHub Copilot in VS Code/);
  assert.match(report.out, /only a total for 1 session\. The whole session counts on the day it ended/);
  assert.match(report.out, /Not included: 2 VS Code chats from its older chat engine/);
  assert.match(report.out, /Not included: 1 Copilot session with no token data/);
  assert.match(report.out, /gpt-6-luna counts as sonnet/);
  assert.equal(cli(["html", "out.html"]).code, 0);
  const html = readFileSync(join(home, "out.html"), "utf8");
  assert.match(html, /Tools covered: GitHub Copilot CLI, GitHub Copilot in VS Code\./);
  assert.match(html, /Not included: 2 VS Code chats/);
  assert.match(html, /only a total for 1 session/);
  for (const text of [report.out, html, cli(["import"]).out, cli(["report", "--to", "2020-01-01"]).err]) assert.doesNotMatch(text, /Claude Code/);
});

test("the notes follow --from, --to and --tool", () => {
  claudeTranscript();
  copilotHome();
  assert.match(cli(["import"]).out, /Claude Code: scanned 1 transcripts[\s\S]*GitHub Copilot: 1 sessions with a record per request, 1 with a total only, 1 with no token data/);
  const early = cli(["report", "--to", "2026-11-04"]).out;
  assert.match(early, /Not included: 1 VS Code chat from/);
  assert.doesNotMatch(early, /no token data|only a total/);
  assert.doesNotMatch(cli(["report", "--tool", "claude-code"]).out, /Copilot|VS Code|by tool/);
  const cliOnly = cli(["report", "--tool", "copilot-cli"]).out;
  assert.match(cliOnly, /no token data/);
  assert.doesNotMatch(cliOnly, /VS Code|by tool/);
  const vscode = cli(["report", "--tool", "copilot-vscode"]).out;
  assert.match(vscode, /2 VS Code chats/);
  assert.doesNotMatch(vscode, /no token data|only a total/);
});

test("a session whose total falls outside the dates is reported as not included", () => {
  session("s1", [message("2026-11-03"), shutdown("2026-11-05", { m: [100, 5, 80, 3] })]);
  session("s2", [usage("u1", { source: "s2" })]);
  const missing = /Not included: 1 Copilot session active on these dates but ended outside them/;
  assert.match(cli(["report", "--to", "2026-11-04"]).out, missing);
  assert.doesNotMatch(cli(["report"]).out, missing);
});

test("--by tool gives a block per tool, and an unknown tool is refused", () => {
  claudeTranscript();
  copilotHome();
  cli(["import"]);
  assert.match(cli(["report", "--by", "tool"]).out, /== claude-code ==[\s\S]*== copilot-cli ==[\s\S]*== copilot-vscode ==/);
  assert.match(cli(["report", "--tool", "cursor"]).err, /--tool must be claude-code, copilot-cli, copilot-vscode/);
});

test("summary shows Copilot's own request count for a total, and says so", () => {
  copilotHome();
  const { out } = cli(["summary"]);
  assert.match(out, /2026-11-05 claude-sonnet-4\.6 +3 /);
  assert.match(out, /only a total for 1 session/);
  assert.doesNotMatch(cli(["summary", "--tool", "copilot-vscode"]).out, /only a total|claude-sonnet/);
});

test("with nothing to estimate, the error still says what was left out", () => {
  chatFile("a", "2026-11-03");
  const { code, err } = cli(["report"]);
  assert.equal(code, 1);
  assert.match(err, /No usage in that range[\s\S]*Not included: 1 VS Code chat/);
});

test("a failed Copilot import is a warning, and the report still shows", () => {
  claudeTranscript();
  cli(["import"]);
  const bad = join(home, "bad");
  mkdirSync(bad);
  writeFileSync(join(bad, "session-state"), ""); // a file where the folder should be: nothing to import
  assert.equal(cli(["report"], { COPILOT_HOME: bad }).err, "");
  copilotHome();
  const db = new DatabaseSync(join(home, "usage.db"));
  db.exec("CREATE TRIGGER refuse BEFORE INSERT ON usage BEGIN SELECT RAISE(ABORT, 'refused'); END");
  db.close();
  const { code, out, err } = cli(["report"]);
  assert.equal(code, 0);
  assert.match(err, /Warning: the Copilot import failed.*refused/);
  assert.match(out, /input: 1,000/);
});

test("COPILOT_HOME moves the Copilot folder", () => {
  session("s1", [usage("u1")]);
  assert.equal(cli(["report"], { COPILOT_HOME: join(home, "elsewhere") }).code, 1);
  assert.equal(cli(["report"], { COPILOT_HOME: copilot(), HOME: join(home, "elsewhere") }).code, 0);
});

test("the hook records the Claude Code session only, and never fails", () => {
  claudeTranscript();
  copilotHome();
  const payload = JSON.stringify({ transcript_path: join(home, ".claude", "projects", "p", "t.jsonl") });
  assert.equal(cli(["hook"], { input: payload }).code, 0);
  assert.equal(cli(["hook"], { input: "not json" }).code, 0);
  const s = UsageStore.open(join(home, "usage.db"));
  assert.deepEqual(Object.keys(s.tokenCounts("tool")), ["claude-code"]);
  s.close();
});

test("TOKEN_USAGE_DB sets the database, and CLAUDE_TOKEN_DB still works without it", () => {
  session("s1", [usage("u1")]);
  const [a, b] = [join(home, "a.db"), join(home, "b.db")];
  cli(["report"], { TOKEN_USAGE_DB: a, CLAUDE_TOKEN_DB: b });
  assert.deepEqual([existsSync(a), existsSync(b)], [true, false]);
  cli(["report"], { TOKEN_USAGE_DB: "", CLAUDE_TOKEN_DB: b });
  assert.equal(existsSync(b), true);
});

// The database as the first version made it.
function oldDatabase(): string {
  const path = join(home, "old.db");
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE usage (request_id TEXT PRIMARY KEY, session_id TEXT, timestamp TEXT, model TEXT, cwd TEXT, is_sidechain INTEGER,
    input_tokens INTEGER, output_tokens INTEGER, cache_creation_input_tokens INTEGER, cache_read_input_tokens INTEGER, transcript_path TEXT)`);
  const insert = db.prepare("INSERT INTO usage VALUES (?,?,?,?,?,?,?,?,?,?,?)");
  for (let i = 0; i < 50; i++) insert.run(`r${i}`, "c1", at("2026-11-03"), "claude-opus-4-5", "/work/demo", 0, i, 1, 2, 3, "/t.jsonl");
  db.close();
  return path;
}
const rowsOf = (path: string) => {
  const db = new DatabaseSync(path);
  try {
    return db.prepare("SELECT * FROM usage ORDER BY request_id").all().map((r) => ({ ...r }));
  } finally {
    db.close();
  }
};

test("an old database keeps every row, marked claude-code, and can be opened again", () => {
  const path = oldDatabase();
  const expected = rowsOf(path).map((r) => ({ ...r, tool: "claude-code", session_requests: null }));
  for (let i = 0; i < 2; i++) UsageStore.open(path).close();
  assert.deepEqual(rowsOf(path), expected);
});

test("several processes can open an old database at the same moment", async () => {
  const path = oldDatabase();
  const lock = new DatabaseSync(path);
  lock.exec("BEGIN IMMEDIATE"); // holds every process between its first look at the columns and its change
  const script = `import { UsageStore } from ${JSON.stringify(join(import.meta.dirname, "..", "local", "store.ts"))}; UsageStore.open(process.argv[1]).close();`;
  const exits = Array.from({ length: 4 }, () => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", script, path], { env: env(), stdio: "inherit" });
    return new Promise((resolve) => child.on("exit", resolve));
  });
  await new Promise((resolve) => setTimeout(resolve, 800));
  lock.exec("COMMIT");
  lock.close();
  assert.deepEqual(await Promise.all(exits), [0, 0, 0, 0]);
  const rows = rowsOf(path);
  assert.equal(rows.length, 50);
  assert.ok(rows.every((r) => r.tool === "claude-code"));
});
