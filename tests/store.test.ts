import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { byPeriod, weekOf } from "../local/html.ts";
import { UsageStore } from "../local/store.ts";
import { hookTranscripts } from "../local/transcripts.ts";

function assistant(
  requestId: string,
  { day = "2026-11-03", model = "claude-opus-4-5", session = "s1", input = 0, output = 0, cache_write = 0, cache_read = 0 } = {},
) {
  return {
    type: "assistant",
    requestId,
    sessionId: session,
    timestamp: `${day}T10:00:00.000Z`,
    message: {
      model,
      usage: {
        input_tokens: input,
        output_tokens: output,
        cache_creation_input_tokens: cache_write,
        cache_read_input_tokens: cache_read,
      },
    },
  };
}

let store: UsageStore;
let dir: string;

beforeEach(() => {
  store = UsageStore.open(":memory:");
  dir = mkdtempSync(join(tmpdir(), "usage-store-"));
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

function record(...lines: (string | object)[]) {
  const path = join(dir, `t${readdirSync(dir).length}.jsonl`);
  writeFileSync(path, lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n") + "\n");
  store.recordTranscripts([path]);
}

test("a streamed request counts once, with its largest counts", () => {
  record(assistant("r1", { input: 10, output: 1, cache_read: 500 }), assistant("r1", { input: 10, output: 40, cache_read: 500 }));
  record(assistant("r1", { input: 10, output: 5, cache_read: 500 })); // seen again later
  assert.deepEqual(store.tokenCounts().total["claude-opus-4-5"], {
    input: 10, output: 40, cache_write: 0, cache_read: 500, requests: 1,
  });
});

test("skips lines that are not requests", () => {
  record(
    "not json",
    "",
    { type: "user", requestId: "u1", message: { usage: { input_tokens: 9 } } },
    { type: "assistant", requestId: "r0", message: { model: "m" } }, // no usage
    assistant("r1", { input: 3 }),
  );
  assert.equal(store.totals().requests, 1);
});

test("synthetic requests are not counted", () => {
  record(assistant("r1", { input: 3 }), assistant("r2", { model: "<synthetic>", input: 5 }));
  assert.deepEqual(Object.keys(store.tokenCounts().total), ["claude-opus-4-5"]);
  assert.equal(store.totals().requests, 1);
});

test("groups by day and model within a date range", () => {
  record(
    assistant("r1", { day: "2026-11-01", input: 1 }),
    assistant("r2", { day: "2026-11-02", input: 2, session: "s2" }),
    assistant("r3", { day: "2026-11-02", input: 4, model: "claude-haiku-4-5", session: "s2" }),
    assistant("r4", { day: "2026-11-03", input: 8, session: "s3" }),
  );
  const byDay = store.tokenCounts("day", { from: "2026-11-02", to: "2026-11-03" });
  assert.deepEqual(Object.keys(byDay).sort(), ["2026-11-02", "2026-11-03"]);
  assert.equal(byDay["2026-11-02"]["claude-haiku-4-5"].input, 4);

  const byModel = store.tokenCounts("model", { from: "2026-11-02" });
  assert.equal(byModel["claude-opus-4-5"]["claude-opus-4-5"].input, 10);

  assert.deepEqual(store.totals({ from: "2026-11-02", to: "2026-11-03" }), {
    requests: 3, sessions: 2, first_day: "2026-11-02", last_day: "2026-11-03",
  });
});

test("a missing transcript throws", () => {
  assert.throws(() => store.recordTranscripts([join(dir, "missing.jsonl")]));
});

test("hook paths include subagent transcripts stored beside the main one", () => {
  const main = join(dir, "abc.jsonl");
  writeFileSync(main, "");
  mkdirSync(join(dir, "abc", "subagents"), { recursive: true });
  writeFileSync(join(dir, "abc", "subagents", "agent-1.jsonl"), "");
  const paths = hookTranscripts({ transcript_path: main, agent_transcript_path: join(dir, "gone.jsonl") });
  assert.deepEqual(paths.sort(), [join(dir, "abc", "subagents", "agent-1.jsonl"), main].sort());
});

test("weeks start on Monday and merge daily counts; days stay as they are", () => {
  assert.equal(weekOf("2026-11-30"), "2026-11-30"); // Monday
  assert.equal(weekOf("2026-12-06"), "2026-11-30"); // Sunday
  assert.equal(weekOf("2026-12-07"), "2026-12-07");
  const c = { input: 1, output: 2, cache_write: 3, cache_read: 4, requests: 1 };
  const days = { "2026-12-01": { m: c }, "2026-12-03": { m: c }, "2026-12-08": { m: c } };
  const weeks = byPeriod(days, "week");
  assert.deepEqual(Object.keys(weeks).sort(), ["2026-11-30", "2026-12-07"]);
  assert.equal(weeks["2026-11-30"].m.cache_read, 8);
  const perDay = byPeriod(days, "day");
  assert.deepEqual(Object.keys(perDay).sort(), Object.keys(days));
  assert.equal(perDay["2026-12-01"].m.cache_read, 4);
});
