// Builds the Grafana dashboard pipeline/grafana/dashboards/claude-energy.json.
// Edit this file, not the JSON, then run: node tools/dashboard.ts
//
// Nothing on the dashboard is per person: queries may count users, never show
// one. Every stat carries the number of contributors behind it.

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPO } from "./promtool.ts";

export const OUT = join(REPO, "pipeline", "grafana", "dashboards", "claude-energy.json");
export const UID = "claude-energy";

const DS = { type: "prometheus", uid: "prometheus" };
const SEL = `team=~"$team",model=~"$model"`;
const EST = `${SEL},cache=~"default|$cache"`;

/** Number of people with any tokens in the window, 0 when none. */
const contributors = (window: string, extra = "") =>
  `count(count by (user) (sum_over_time(ai_tokens_increment{${SEL}${extra}}[${window}]) > 0)) or vector(0)`;
/** Same, per team. */
const contributorsBy = (label: string, window: string) =>
  `count by (${label}) (count by (${label}, user) (sum_over_time(ai_tokens_increment{${SEL}}[${window}]) > 0))`;
/** Sum of one quantity of the selected method over a window. */
const estimate = (quantity: string, window: string, method = "$method") =>
  `sum(sum_over_time(ai_estimate_increment{${EST},method="${method}",quantity="${quantity}"}[${window}]))`;
// Bars: at the start of each step, sum the step that follows, so each bar is
// labelled with the period it covers. The window equals the step ($__interval,
// at least 1d), so long ranges get wider bars instead of skipped days.
const day = (expr: string) => `sum_over_time(${expr}[$__interval] offset -$__interval)`;

type Target = { expr: string; legendFormat?: string; instant?: boolean; format?: string; refId?: string };
type Panel = Record<string, unknown>;

let nextId = 1;
const targets = (ts: Target[]) =>
  ts.map((t, i) => ({
    datasource: DS,
    refId: t.refId ?? String.fromCharCode(65 + i),
    expr: t.expr,
    legendFormat: t.legendFormat ?? "__auto",
    instant: t.instant ?? false,
    range: !(t.instant ?? false),
    format: t.format ?? "time_series",
  }));

function stat(title: string, x: number, y: number, w: number, ts: Target[], unit = "short", description = ""): Panel {
  return {
    id: nextId++, type: "stat", title, description, datasource: DS,
    gridPos: { x, y, w, h: 5 },
    targets: targets(ts.map((t) => ({ ...t, instant: true }))),
    fieldConfig: {
      defaults: { unit, decimals: unit === "none" ? 0 : 2, noValue: "not covered by this method", color: { mode: "fixed", fixedColor: "#2f6f4f" } },
      overrides: [{ matcher: { id: "byName", options: "contributors" }, properties: [{ id: "unit", value: "none" }, { id: "decimals", value: 0 }, { id: "color", value: { mode: "fixed", fixedColor: "#7a7a7a" } }] }],
    },
    options: { textMode: "value_and_name", colorMode: "value", graphMode: "none", reduceOptions: { calcs: ["lastNotNull"], fields: "", values: false } },
  };
}

function timeseries(title: string, x: number, y: number, w: number, ts: Target[], unit: string, opts: { bars?: boolean; stack?: string; interval?: string; description?: string } = {}): Panel {
  return {
    id: nextId++, type: "timeseries", title, description: opts.description ?? "", datasource: DS,
    gridPos: { x, y, w, h: 8 },
    interval: opts.interval ?? "1d",
    targets: targets(ts),
    fieldConfig: {
      defaults: {
        unit, noValue: "not covered by this method",
        custom: {
          drawStyle: opts.bars ? "bars" : "line", fillOpacity: opts.bars ? 80 : 10, lineWidth: 2, barAlignment: -1,
          stacking: { mode: opts.stack ?? "none", group: "A" }, showPoints: "auto",
        },
      },
      overrides: [{
        matcher: { id: "byName", options: "contributors" },
        properties: [
          { id: "custom.axisPlacement", value: "right" }, { id: "custom.drawStyle", value: "line" },
          { id: "custom.stacking", value: { mode: "none" } }, { id: "unit", value: "none" }, { id: "decimals", value: 0 },
          { id: "color", value: { mode: "fixed", fixedColor: "#7a7a7a" } }, { id: "custom.fillOpacity", value: 0 },
        ],
      }],
    },
    options: { legend: { displayMode: "list", placement: "bottom" }, tooltip: { mode: "multi" } },
  };
}

function table(title: string, x: number, y: number, w: number, h: number, ts: Target[], transformations: object[] = [], description = ""): Panel {
  return {
    id: nextId++, type: "table", title, description, datasource: DS,
    gridPos: { x, y, w, h },
    targets: targets(ts.map((t) => ({ ...t, instant: true, format: "table" }))),
    transformations,
    fieldConfig: {
      defaults: { decimals: 3 },
      overrides: [{ matcher: { id: "byRegexp", options: "^(contributors|tokens)$" }, properties: [{ id: "decimals", value: 0 }] }],
    },
    options: { showHeader: true },
  };
}

const row = (title: string, y: number): Panel => ({ id: nextId++, type: "row", title, collapsed: false, gridPos: { x: 0, y, w: 24, h: 1 }, panels: [] });

const contributorsTarget = (window: string): Target => ({ expr: contributors(window), legendFormat: "contributors" });
const dailyContributors: Target = {
  expr: `count(count by (user) (${day(`ai_tokens_increment{${SEL}}`)} > 0))`,
  legendFormat: "contributors",
};

const METHODS = ["couch", "claudecarbon", "watershed-hyperscaler", "watershed-unknown", "watershed-simplified"];

export function buildDashboard(): object {
  nextId = 1;
  const panels: Panel[] = [
    row("Selected range", 0),
    stat("Contributors", 0, 1, 4, [{ expr: contributors("$__range"), legendFormat: "contributors" }], "none",
      "People with any Claude Code tokens in the selected range. Nobody is shown individually."),
    stat("Engineers using Claude Code (30 days)", 4, 1, 5, [
      { expr: contributors("30d"), legendFormat: "contributors" },
      { expr: "vector($engineers)", legendFormat: "engineers in scope" },
    ], "none", "X of N: set N with the 'engineers' variable."),
    stat("Contributors 7 / 30 / 90 days", 9, 1, 5, [
      { expr: contributors("7d"), legendFormat: "7 days" },
      { expr: contributors("30d"), legendFormat: "30 days" },
      { expr: contributors("90d"), legendFormat: "90 days" },
    ], "none"),
    stat("Tokens", 14, 1, 4, [
      { expr: `sum(sum_over_time(ai_tokens_increment{${SEL}}[$__range]))`, legendFormat: "tokens" },
      contributorsTarget("$__range"),
    ]),
    stat("Electricity ($method)", 18, 1, 6, [
      { expr: estimate("kwh", "$__range"), legendFormat: "electricity" },
      contributorsTarget("$__range"),
    ], "kwatth"),
    stat("Emissions ($method)", 0, 6, 12, [
      { expr: estimate("total_loc", "$__range"), legendFormat: "total, location-based" },
      { expr: estimate("op_loc", "$__range"), legendFormat: "operational, location" },
      { expr: estimate("op_mkt", "$__range"), legendFormat: "operational, market" },
      { expr: estimate("embodied", "$__range"), legendFormat: "embodied" },
      { expr: estimate("training", "$__range"), legendFormat: "training" },
      contributorsTarget("$__range"),
    ], "kgCO2e", "kgCO2e. total = operational (location-based) + embodied + training."),
    stat("Range across methods (kgCO2e, total location-based)", 12, 6, 12, [
      { expr: `min(sum by (method) (sum_over_time(ai_estimate_increment{${EST},quantity="total_loc"}[$__range])))`, legendFormat: "lowest" },
      { expr: `max(sum by (method) (sum_over_time(ai_estimate_increment{${EST},quantity="total_loc"}[$__range])))`, legendFormat: "highest" },
      contributorsTarget("$__range"),
    ], "kgCO2e", "Lowest and highest total across the methods that estimate emissions. Watershed is the reference."),
    table("Every method for the selected range", 0, 11, 24, 7, [
      { expr: `sum by (method, quantity) (sum_over_time(ai_estimate_increment{${EST}}[$__range]))` },
    ], [
      { id: "groupingToMatrix", options: { rowField: "method", columnField: "quantity", valueField: "Value", emptyValue: "null" } },
      { id: "organize", options: { indexByName: { "method\\quantity": 0, kwh: 1, op_loc: 2, op_mkt: 3, embodied: 4, training: 5, total_loc: 6 }, renameByName: { "method\\quantity": "method", kwh: "kWh", op_loc: "op loc kg", op_mkt: "op mkt kg", embodied: "embodied kg", training: "training kg", total_loc: "total loc kg" } } },
    ], "kWh and kgCO2e. An empty cell means the method does not cover it. Watershed uses the 'cache' variable."),

    row("Trends", 18),
    timeseries("Emissions per active engineer, trailing 7 days ($method)", 0, 19, 12, [
      // Each point covers the 7 days ending with the step it is drawn at.
      {
        expr: `sum(sum_over_time(ai_estimate_increment{${EST},method="$method",quantity="total_loc"}[7d] offset -$__interval)) / (count(count by (user) (sum_over_time(ai_tokens_increment{${SEL}}[7d] offset -$__interval) > 0)) > 0)`,
        legendFormat: "kgCO2e per contributor",
      },
      { expr: `count(count by (user) (sum_over_time(ai_tokens_increment{${SEL}}[7d] offset -$__interval) > 0)) or vector(0)`, legendFormat: "contributors" },
    ], "kgCO2e", { description: "The main reduction trend: does not rise just because more people use Claude Code." }),
    timeseries("Model mix (% of tokens)", 12, 19, 12, [
      {
        expr: `sum by (family) (label_replace(label_replace(label_replace(label_replace(${day(`ai_tokens_increment{${SEL}}`)}, "family", "other", "model", ".*"), "family", "opus", "model", "(?i).*opus.*"), "family", "sonnet", "model", "(?i).*sonnet.*"), "family", "haiku", "model", "(?i).*haiku.*"))`,
        legendFormat: "{{family}}",
      },
    ], "short", { bars: true, stack: "percent", description: "Share of all tokens by model family. Smaller models use less electricity per token." }),
    timeseries("Tokens per day (or per bar)", 0, 27, 12, [
      { expr: `sum by (token_type) (${day(`ai_tokens_increment{${SEL}}`)})`, legendFormat: "{{token_type}}" },
      dailyContributors,
    ], "short", { bars: true, stack: "normal" }),
    timeseries("Electricity per day, every method", 12, 27, 12, [
      { expr: `sum by (method) (${day(`ai_estimate_increment{${EST},quantity="kwh"}`)})`, legendFormat: "{{method}}" },
    ], "kwatth"),
    timeseries("kWh per day ($method)", 0, 35, 12, [
      { expr: `sum(${day(`ai_estimate_increment{${EST},method="$method",quantity="kwh"}`)})`, legendFormat: "kWh" },
      dailyContributors,
    ], "kwatth", { bars: true }),
    timeseries("kgCO2e per day ($method)", 12, 35, 12, [
      { expr: `sum by (quantity) (${day(`ai_estimate_increment{${EST},method="$method",quantity=~"op_loc|embodied|training"}`)})`, legendFormat: "{{quantity}}" },
      dailyContributors,
    ], "kgCO2e", { bars: true, stack: "normal", description: "Location-based operational, embodied and training emissions." }),

    row("Breakdowns and factors", 43),
    table("By team ($method, selected range)", 0, 44, 12, 7, [
      { expr: `sum by (team) (sum_over_time(ai_estimate_increment{${EST},method="$method",quantity="kwh"}[$__range]))`, refId: "kWh" },
      { expr: `sum by (team) (sum_over_time(ai_estimate_increment{${EST},method="$method",quantity="total_loc"}[$__range]))`, refId: "kgCO2e" },
      { expr: contributorsBy("team", "$__range"), refId: "contributors" },
    ], [{ id: "merge", options: {} }, { id: "organize", options: { renameByName: { "Value #kWh": "kWh", "Value #kgCO2e": "kgCO2e (total)", "Value #contributors": "contributors" }, excludeByName: { Time: true } } }],
    "A team of one is one person: read the contributors column."),
    table("By model ($method, selected range)", 12, 44, 12, 7, [
      { expr: `sum by (model) (sum_over_time(ai_tokens_increment{${SEL}}[$__range]))`, refId: "tokens" },
      { expr: `sum by (model) (sum_over_time(ai_estimate_increment{${EST},method="$method",quantity="kwh"}[$__range]))`, refId: "kWh" },
      { expr: `sum by (model) (sum_over_time(ai_estimate_increment{${EST},method="$method",quantity="total_loc"}[$__range]))`, refId: "kgCO2e" },
      { expr: contributorsBy("model", "$__range"), refId: "contributors" },
    ], [{ id: "merge", options: {} }, { id: "organize", options: { renameByName: { "Value #tokens": "tokens", "Value #kWh": "kWh", "Value #kgCO2e": "kgCO2e (total)", "Value #contributors": "contributors" }, excludeByName: { Time: true } } }]),
    table("Models using ClaudeCarbon's sonnet fallback", 0, 51, 8, 6, [
      { expr: `sum by (model) (sum_over_time(ai_tokens_increment{${SEL},model!~"(?i).*(haiku|sonnet|opus).*"}[$__range]))` },
    ], [{ id: "organize", options: { excludeByName: { Time: true }, renameByName: { Value: "tokens" } } }],
    "Model names containing none of haiku, sonnet, opus. Usually empty."),
    table("Factors in use", 8, 51, 16, 12, [
      { expr: `last_over_time({__name__=~"ai_factor_.+"}[30d])` },
    ], [{ id: "organize", options: { excludeByName: { Time: true }, renameByName: { __name__: "factor", Value: "value" } } }],
    "Edit pipeline/rules/factors.rules.yml and methods/*.ts together; a change applies from then on."),
  ];

  const custom = (name: string, label: string, values: string[], current: string, description: string) => ({
    name, label, type: "custom", description, query: values.join(","), multi: false, includeAll: false,
    current: { text: current, value: current },
    options: values.map((v) => ({ text: v, value: v, selected: v === current })),
  });
  const labelVar = (name: string) => ({
    name, label: name, type: "query", datasource: DS,
    query: { query: `label_values(ai_tokens_increment, ${name})`, refId: "vars" },
    definition: `label_values(ai_tokens_increment, ${name})`,
    multi: true, includeAll: true, allValue: ".*", refresh: 2, sort: 1,
    current: { text: "All", value: "$__all" },
  });

  return {
    uid: UID,
    title: "Claude Code energy and emissions",
    description: "Engineering's Claude Code footprint. No individual is shown; every figure comes with its number of contributors.",
    timezone: "utc",
    editable: true,
    schemaVersion: 41,
    time: { from: "now-30d", to: "now" },
    refresh: "",
    tags: ["claude-code", "energy"],
    templating: {
      list: [
        custom("method", "method", METHODS, "watershed-hyperscaler", "Method for the single-method panels. Watershed is the reference."),
        custom("cache", "Watershed cache", ["discount", "full"], "discount", "discount: cache read 0.1x, write 1.25x. full: cached tokens count as input."),
        labelVar("team"),
        labelVar("model"),
        { name: "engineers", label: "engineers in scope", type: "textbox", query: "1", current: { text: "1", value: "1" }, description: "How many engineers the dashboard covers, for 'X of N used Claude Code'." },
      ],
    },
    panels,
  };
}

if (import.meta.main) {
  writeFileSync(OUT, JSON.stringify(buildDashboard(), null, 2) + "\n");
  console.log(`Wrote ${OUT}`);
}
