import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { assumedFamilies, family } from "../methods/claudecarbon.ts";
import { range, runMethods, sweepCacheRead, sweepRange, type CountsByModel, type Estimates } from "../methods/index.ts";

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

test("ClaudeCarbon's family comes from the Claude name, then the size words, then sonnet", () => {
  const expected = {
    "Claude-OPUS-5-5": "opus",
    "claude-opus-5-5-mini": "opus",
    "gemini-3-pro": "sonnet",
    "gemini-3-flash": "haiku",
    "gpt-5-mini": "haiku",
    "gpt-5-nano": "haiku",
    "gpt-5.5-pro": "opus",
    "GPT-5.5-PRO": "opus",
    "gpt-5-pro-mini": "haiku",
    "gpt-5-professional": "sonnet",
    "gpt-6-luna": "sonnet",
    "mai-code-2-flash": "haiku",
    "mystery-model": "sonnet",
  };
  assert.deepEqual(Object.fromEntries(Object.keys(expected).map((m) => [m, family(m)])), expected);
});

test("assumedFamilies lists each non-Claude model once, sorted, with its family", () => {
  assert.deepEqual(assumedFamilies(["mystery-model", "claude-opus-5-5", "gpt-5-mini", "mystery-model"]), [
    { model: "gpt-5-mini", family: "haiku" },
    { model: "mystery-model", family: "sonnet" },
  ]);
});

test("the cache-read sweep: 0.1x is every method's own value, and only electricity moves", () => {
  const own = runMethods(fixture.counts);
  const sweep = sweepCacheRead(fixture.counts);
  for (const [method, r] of Object.entries(own)) {
    const { low, central, high } = { low: sweep.low[method], central: sweep.central[method], high: sweep.high[method] };
    assert.ok(Math.abs(central.kwh! - r.kwh!) < 1e-9, method);
    assert.ok(low.kwh! < r.kwh! && r.kwh! < high.kwh!, method);
    assert.equal(low.embodied, r.embodied, method);
    assert.equal(high.training, r.training, method);
  }
  // Couch: 48 M cache reads at 0.25 instead of 0.1 of 390 Wh/MTok.
  assert.ok(Math.abs(sweep.high.couch.kwh! - own.couch.kwh! - (48 * 0.15 * 390) / 1000) < 1e-9);
  const band = sweepRange(sweep, "kwh")!;
  assert.equal(band.min, range(sweep.low, "kwh")!.min);
  assert.equal(band.max, range(sweep.high, "kwh")!.max);
});

test("with cache full, the sweep leaves Watershed unchanged", () => {
  const sweep = sweepCacheRead(fixture.counts, { cache: "full" });
  assert.equal(sweep.low["watershed-hyperscaler"].kwh, sweep.high["watershed-hyperscaler"].kwh);
  assert.ok(sweep.low.couch.kwh! < sweep.high.couch.kwh!);
});

test("range spans the methods that cover a quantity", () => {
  const r = runMethods(fixture.counts);
  const kwh = range(r, "kwh")!;
  const all = Object.values(r).map((e) => e.kwh!);
  assert.equal(kwh.min, Math.min(...all));
  assert.equal(kwh.max, Math.max(...all));
  assert.equal(range({ couch: { kwh: 1 } }, "op_loc"), undefined);
});
