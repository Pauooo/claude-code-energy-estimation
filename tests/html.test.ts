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
