import assert from "node:assert/strict";
import { test } from "node:test";
import { renderHtml } from "../local/html.ts";

const days = {
  "2026-12-01": { "claude-opus-5-5": { input: 2e6, output: 3e5, cache_write: 1e6, cache_read: 4e7, requests: 100 } },
  "2026-12-02": { "claude-sonnet-5-5": { input: 1e6, output: 1e5, cache_write: 5e5, cache_read: 2e7, requests: 50 } },
};

test("the report draws the fridge and Paris to Strasbourg lines and restates the totals as km", () => {
  const html = renderHtml(days, { cache: "discount" });
  assert.match(html, /one EU fridge-freezer for a day/);
  assert.match(html, /Paris to Strasbourg by TGV/);
  assert.match(html, /in an electric car/);
  assert.match(html, /by TGV for one passenger/);
  assert.match(html, /On average a day here used [0-9.]+ times that/);
});

test("the report shows the cache-read sweep in both tables and on the charts", () => {
  const html = renderHtml(days, { cache: "discount" });
  assert.match(html, /<td>range, cache read 0\.01-0\.25x<\/td>/);
  assert.match(html, /kWh at 0\.01×.*kWh at 0\.1×.*kWh at 0\.25×/);
  // One vertical bar per day on each of the two method charts.
  assert.equal(html.match(/cache read 0\.01–0\.25×: /g)?.length, 4);
});

test("by week, the fridge line covers 7 days", () => {
  assert.match(renderHtml(days, { cache: "discount" }, "week"), /one EU fridge-freezer for a week/);
});

test("the model mix shows non-Claude models apart from the Claude families, with the family each counts as", () => {
  const c = { input: 100, output: 0, cache_write: 0, cache_read: 0, requests: 1 };
  const mixed = { "2026-12-01": { "claude-sonnet-5-5": { ...c, input: 300 }, "gpt-6-luna": c } };
  const html = renderHtml(mixed, { cache: "discount" });
  assert.match(html, /<title>2026-12-01 sonnet: 75\.0<\/title>/);
  assert.match(html, /<title>2026-12-01 other, counted as sonnet: 25\.0<\/title>/);
  assert.match(html, /Other models are 25\.0% of these tokens.*this project's assumption, not ClaudeCarbon's/);
  assert.match(html, /<li>gpt-6-luna counts as sonnet<\/li>/);
  assert.doesNotMatch(renderHtml(days, { cache: "discount" }), /Other models are|other, counted as/);
});

test("rows without tokens give a share of 0, not NaN", () => {
  const none = { "2026-12-01": { "gpt-6-luna": { input: 0, output: 0, cache_write: 0, cache_read: 0, requests: 1 } } };
  assert.doesNotMatch(renderHtml(none, { cache: "discount" }), /NaN% of these tokens/);
});

test("the page names its tools, and compares them only when there are several", () => {
  const tools = { "claude-code": days["2026-12-01"], "copilot-cli": days["2026-12-02"] };
  const html = renderHtml(days, { cache: "discount" }, "day", { byTool: tools, notes: ["a <note>"] });
  assert.match(html, /<h1>My AI coding footprint<\/h1>\n<p>Tools covered: Claude Code, GitHub Copilot CLI\.<\/p>/);
  assert.match(html, /<h2>By tool<\/h2>/);
  assert.match(html, /a &lt;note&gt;/);
  const one = renderHtml(days, { cache: "discount" }, "day", { byTool: { "claude-code": days["2026-12-01"] } });
  assert.doesNotMatch(one, /<h2>By tool/);
});
