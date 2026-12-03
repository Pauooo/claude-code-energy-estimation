import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { compare, transcriptTotals } from "../tools/reconcile.ts";

test("equal counts differ by 0", () => {
  assert.deepEqual(compare({ m: { input: 100 } }, { m: { input: 100 } }), [["m", "input", 100, 100, 0]]);
});

test("transcript 100 vs pipeline 102 differs by 0.02", () => {
  assert.deepEqual(compare({ m: { output: 100 } }, { m: { output: 102 } }), [["m", "output", 100, 102, 0.02]]);
});

test("a model on one side only appears with 0 on the other and difference 1", () => {
  assert.deepEqual(compare({ a: { input: 5 } }, { b: { input: 7 } }), [
    ["a", "input", 5, 0, 1],
    ["b", "input", 0, 7, 1],
  ]);
});

test("transcript totals count each request once, skipping synthetic ones", () => {
  const dir = mkdtempSync(join(tmpdir(), "reconcile-"));
  try {
    const line = (id: string, model: string, output: number) =>
      JSON.stringify({ type: "assistant", requestId: id, message: { model, usage: { input_tokens: 1, output_tokens: output } } });
    const main = join(dir, "main.jsonl");
    const sub = join(dir, "sub.jsonl");
    writeFileSync(main, [line("r1", "m", 3), line("r1", "m", 9), line("r2", "<synthetic>", 4)].join("\n"));
    writeFileSync(sub, line("r3", "m", 1));
    assert.deepEqual(transcriptTotals([main, sub]), { m: { input: 2, output: 10, cache_write: 0, cache_read: 0 } });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
