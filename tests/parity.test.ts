import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { compareFactors, FACTORS, loadFactors } from "../tools/parity.ts";

const original = readFileSync(FACTORS, "utf8");

function withCopy(edit: (text: string) => string, fn: (path: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "factors-"));
  const path = join(dir, "factors.rules.yml");
  writeFileSync(path, edit(original));
  try {
    fn(path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the repository's factors match the TypeScript methods", () => {
  assert.deepEqual(compareFactors(loadFactors(FACTORS)), []);
});

test("a deleted factor is reported", () => {
  const opus = /\s*# ClaudeCarbon: J per token, Opus family.*\n.*\n.*\n.*labels: \{ method: claudecarbon, model_family: opus \}/;
  assert.match(original, opus);
  withCopy(
    (t) => t.replace(opus, ""),
    (p) => assert.deepEqual(compareFactors(loadFactors(p)), [
      'missing: ai_factor_j_per_token{method="claudecarbon",model_family="opus"} (methods: 2)',
    ]),
  );
});

test("a changed factor is reported", () => {
  withCopy(
    (t) => t.replace("expr: vector(1950)", "expr: vector(1951)"),
    (p) => assert.match(compareFactors(loadFactors(p)).join("\n"), /different: .*couch.*output.* 1951 in the rules, 1950 in methods/),
  );
});

test("an unparseable rule throws, naming the line", () => {
  withCopy(
    (t) => t.replace("expr: vector(390)", "expr: vector(3,90)"),
    (p) => assert.throws(() => loadFactors(p), /factors\.rules\.yml:\d+: expected expr: vector/),
  );
});

test("a series defined twice throws", () => {
  withCopy(
    (t) => t.replace("expr: vector(1.56)\n        labels: { method: watershed-unknown }", "expr: vector(1.56)\n        labels: { method: watershed-simplified }"),
    (p) => assert.throws(() => loadFactors(p), /defined twice/),
  );
});
