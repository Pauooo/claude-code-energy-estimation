import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { family, unknownModels } from "../methods/claudecarbon.ts";
import { range, runMethods, type CountsByModel, type Estimates } from "../methods/index.ts";

// Results of the Python methods for the same counts, saved before Python is removed.
const fixture = JSON.parse(readFileSync(new URL("./fixtures/methods-expected.json", import.meta.url), "utf8")) as {
  counts: CountsByModel;
  cases: { opts: { cache: "discount" | "full"; grid: number | null; grid_market: number | null }; results: Estimates }[];
};

for (const { opts, results: expected } of fixture.cases) {
  test(`matches the Python methods (cache=${opts.cache}, grid=${opts.grid}, grid_market=${opts.grid_market})`, () => {
    const actual = runMethods(fixture.counts, {
      cache: opts.cache,
      grid: opts.grid ?? undefined,
      gridMarket: opts.grid_market ?? undefined,
    });
    assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort());
    for (const [method, exp] of Object.entries(expected)) {
      // Same quantities covered, and nothing extra.
      assert.deepEqual(Object.keys(actual[method]).sort(), Object.keys(exp).sort(), method);
      for (const [q, v] of Object.entries(exp)) {
        const a = actual[method][q as keyof typeof exp]!;
        assert.ok(Math.abs(a - (v as number)) <= 1e-9 * Math.max(1, Math.abs(v as number)), `${method}.${q}: ${a} != ${v}`);
      }
    }
  });
}

test("couch covers electricity only", () => {
  const r = runMethods(fixture.counts);
  assert.deepEqual(Object.keys(r.couch), ["kwh"]);
});

test("ClaudeCarbon falls back to sonnet for unknown model names", () => {
  assert.equal(family("Claude-OPUS-5-5"), "opus");
  assert.equal(family("mystery-model"), "sonnet");
  assert.deepEqual(unknownModels(Object.keys(fixture.counts)), ["mystery-model"]);
});

test("range spans the methods that cover a quantity", () => {
  const r = runMethods(fixture.counts);
  const kwh = range(r, "kwh")!;
  const all = Object.values(r).map((e) => e.kwh!);
  assert.equal(kwh.min, Math.min(...all));
  assert.equal(kwh.max, Math.max(...all));
  assert.equal(range({ couch: { kwh: 1 } }, "op_loc"), undefined);
});
