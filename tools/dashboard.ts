// Builds the Grafana dashboard pipeline/grafana/dashboards/claude-energy.json.
// Edit this file, not the JSON, then run: node tools/dashboard.ts
//
// Nothing on the dashboard is per person: queries may count users, never show
// one. The contributor count for the selected range is always on screen.
// The layout follows the local HTML report (local/html.ts).

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPO } from "./promtool.ts";

export const OUT = join(REPO, "pipeline", "grafana", "dashboards", "claude-energy.json");
export const UID = "claude-energy";

const DS = { type: "prometheus", uid: "prometheus" };
const SEL = `team=~"$team"`;
// Watershed is shown with its default cache weights (cache read 0.1x, write 1.25x).
const EST = `${SEL},cache=~"default|discount"`;
const AVERAGE = "average of methods";
// Light, so it stands out on Grafana's dark theme (the HTML report uses dark on white).
const AVERAGE_COLOR = "#e8e8e8";
// Same colour per method as the HTML report, on every panel.
const METHOD_COLORS: Record<string, string> = {
  couch: "#2f6f4f", claudecarbon: "#7fb069", "watershed-hyperscaler": "#e6aa68",
  "watershed-unknown": "#ca3c25", "watershed-simplified": "#4c6085",
};
const KG = "suffix: kgCO2e";

/** One value per method for a quantity over the range or one bar. */
const perMethod = (quantity: string, window: string) =>
  `sum by (method) (sum_over_time(ai_estimate_increment{${EST},quantity="${quantity}"}[${window}]))`;
// Bars: at the start of each step, sum the step that follows, so each bar is
// labelled with the day it covers. The window equals the step ($__interval, at
// least 1d), so long ranges get wider bars instead of skipped days.
const perMethodPerDay = (quantity: string) =>
  `sum by (method) (sum_over_time(ai_estimate_increment{${EST},quantity="${quantity}"}[$__interval] offset -$__interval))`;

type Target = { expr: string; legendFormat?: string; instant?: boolean; format?: string };
type Panel = Record<string, unknown>;

let nextId = 1;
const targets = (ts: Target[]) =>
  ts.map((t, i) => ({
    datasource: DS,
    refId: String.fromCharCode(65 + i),
    expr: t.expr,
    legendFormat: t.legendFormat ?? "__auto",
    instant: t.instant ?? false,
    range: !(t.instant ?? false),
    format: t.format ?? "time_series",
  }));

function stat(title: string, x: number, expr: string, unit: string, decimals: number, description: string): Panel {
  return {
    id: nextId++, type: "stat", title, description, datasource: DS,
    gridPos: { x, y: 0, w: 6, h: 5 },
    targets: targets([{ expr: `${expr} or vector(0)`, instant: true }]),
    fieldConfig: { defaults: { unit, decimals, color: { mode: "fixed", fixedColor: "#2f6f4f" } }, overrides: [] },
    options: { textMode: "value", colorMode: "value", graphMode: "none", justifyMode: "center", reduceOptions: { calcs: ["lastNotNull"], fields: "", values: false } },
  };
}

/** Grouped bars per day, one per method, plus a dark bar for the average of the methods. */
function perDay(title: string, x: number, quantity: string, unit: string, description: string): Panel {
  return {
    id: nextId++, type: "barchart", title, description, datasource: DS,
    gridPos: { x, y: 5, w: 12, h: 10 },
    interval: "1d",
    targets: targets([
      { expr: perMethodPerDay(quantity), legendFormat: "{{method}}" },
      { expr: `avg(${perMethodPerDay(quantity)})`, legendFormat: AVERAGE },
    ]),
    transformations: [{ id: "joinByField", options: { byField: "Time", mode: "outer" } }],
    fieldConfig: {
      defaults: { unit, custom: { fillOpacity: 90, lineWidth: 0 } },
      overrides: [
        ...Object.entries({ ...METHOD_COLORS, [AVERAGE]: AVERAGE_COLOR }).map(([name, color]) => ({
          matcher: { id: "byName", options: name }, properties: [{ id: "color", value: { mode: "fixed", fixedColor: color } }],
        })),
        { matcher: { id: "byName", options: "Time" }, properties: [{ id: "unit", value: "time:MMM D" }] },
      ],
    },
    options: {
      xField: "Time", orientation: "vertical", stacking: "none", groupWidth: 0.75, barWidth: 0.95,
      showValue: "never", xTickLabelSpacing: 100,
      legend: { displayMode: "list", placement: "bottom", showLegend: true },
      tooltip: { mode: "multi" },
    },
  };
}

const METHOD_NOTES = [
  "couch: Wh per million tokens by token type (input 390, output 1950, cache write 490, cache read 39). Electricity only.",
  "claudecarbon: joules per token by model family (haiku 0.3, sonnet 1, opus 2), weighted by token type, x PUE 1.2; CO2 at 384 g/kWh.",
  "watershed-hyperscaler / -unknown / -simplified: Wh per million tokens for input and output, cache read 0.1x and write 1.25x, x PUE; CO2 at 341 g/kWh plus embodied and training emissions.",
  "average of methods: the mean of the methods that estimate the quantity (5 for electricity, 4 for emissions: couch has none).",
].join("\n\n");

export function buildDashboard(): object {
  nextId = 1;
  const panels: Panel[] = [
    stat("Contributors", 0, `count(count by (user) (sum_over_time(ai_tokens_increment{${SEL}}[$__range]) > 0))`, "none", 0,
      "People with any Claude Code tokens in the selected range. Nobody is shown individually. A team of one is one person."),
    stat("Tokens", 6, `sum(sum_over_time(ai_tokens_increment{${SEL}}[$__range]))`, "short", 1,
      "Input, output, cache write and cache read tokens in the selected range."),
    stat("Electricity (average of 5 methods)", 12, `avg(${perMethod("kwh", "$__range")})`, "kwatth", 3,
      "Mean of the 5 methods' electricity estimates. Each method is in the table below."),
    stat("Emissions (average of 4 methods)", 18, `avg(${perMethod("total_loc", "$__range")})`, KG, 3,
      "Mean of the 4 methods that estimate emissions (couch does not). Location-based, including embodied and training emissions where the method covers them."),
    perDay("Electricity per day", 0, "kwh", "kwatth", METHOD_NOTES),
    perDay("Emissions per day (kgCO2e)", 12, "total_loc", KG, METHOD_NOTES),
    {
      id: nextId++, type: "table", title: "Every method for the selected range", description: METHOD_NOTES, datasource: DS,
      gridPos: { x: 0, y: 15, w: 24, h: 7 },
      targets: [
        ...targets([{ expr: perMethod("kwh", "$__range"), instant: true, format: "table" }]).map((t) => ({ ...t, refId: "kWh" })),
        ...targets([{ expr: perMethod("total_loc", "$__range"), instant: true, format: "table" }]).map((t) => ({ ...t, refId: "kgCO2e" })),
      ],
      transformations: [
        { id: "merge", options: {} },
        { id: "organize", options: { excludeByName: { Time: true }, renameByName: { "Value #kWh": "kWh", "Value #kgCO2e": "kgCO2e" } } },
      ],
      fieldConfig: { defaults: { decimals: 3, noValue: "not covered" }, overrides: [] },
      options: { showHeader: true },
    },
  ];

  return {
    uid: UID,
    title: "Claude Code energy and emissions",
    description: "Engineering's Claude Code footprint. No individual is shown; the contributor count is always on screen.",
    timezone: "utc",
    editable: true,
    schemaVersion: 41,
    time: { from: "now-30d", to: "now" },
    refresh: "",
    tags: ["claude-code", "energy"],
    templating: {
      list: [{
        name: "team", label: "team", type: "query", datasource: DS,
        query: { query: "label_values(ai_tokens_increment, team)", refId: "vars" },
        definition: "label_values(ai_tokens_increment, team)",
        multi: true, includeAll: true, allValue: ".*", refresh: 2, sort: 1,
        current: { text: "All", value: "$__all" },
      }],
    },
    panels,
  };
}

if (import.meta.main) {
  writeFileSync(OUT, JSON.stringify(buildDashboard(), null, 2) + "\n");
  console.log(`Wrote ${OUT}`);
}
