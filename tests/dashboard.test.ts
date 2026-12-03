import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildDashboard, OUT } from "../tools/dashboard.ts";

test("the committed dashboard JSON is what tools/dashboard.ts generates", () => {
  assert.deepEqual(JSON.parse(readFileSync(OUT, "utf8")), buildDashboard(), "run: node tools/dashboard.ts");
});

test("no dashboard variable or query selects one person", () => {
  const text = JSON.stringify(buildDashboard());
  assert.doesNotMatch(text, /"name":"user"/);
  assert.doesNotMatch(text, /user=~?\\"/);
});
