/** Estimates per group (total, day or model) as text and CSV rows. */
import { assumedFamilies, type Family } from "../methods/claudecarbon.ts";
import { CACHE_READ_SWEEP, QUANTITIES, range, runMethods, sumModels, sweepCacheRead, sweepRange, TOKEN_TYPES } from "../methods/index.ts";
import type { Estimates, MethodOptions, Quantity, Sweep, TokenCounts } from "../methods/index.ts";
import type { GroupBy, GroupedCounts, Tool } from "./store.ts";

export const QUANTITY_LABELS: Record<Quantity, string> = {
  kwh: "kWh",
  op_loc: "op loc kg",
  op_mkt: "op mkt kg",
  embodied: "embodied kg",
  training: "training kg",
  total_loc: "total loc kg",
};

export const TOOL_NAMES: Record<Tool, string> = {
  "claude-code": "Claude Code",
  "copilot-cli": "GitHub Copilot CLI",
  "copilot-vscode": "GitHub Copilot in VS Code",
};

/** What a report says besides its figures: counts per tool, and notes on what is missing or approximate. */
export type ReportContext = { byTool?: GroupedCounts; notes?: string[] };

export type ReportBlock = { key: string; tokens: TokenCounts; results: Estimates; sweep: Sweep };

/** Name of the row that gives the range over the cache-read sweep. */
export const SWEEP_LABEL = `range, cache read ${CACHE_READ_SWEEP.low}-${CACHE_READ_SWEEP.high}x`;

export function buildReport(groups: GroupedCounts, opts: MethodOptions): ReportBlock[] {
  return Object.keys(groups)
    .sort()
    .map((key) => ({ key, tokens: sumModels(groups[key]), results: runMethods(groups[key], opts), sweep: sweepCacheRead(groups[key], opts) }));
}

/** Usage the report cannot show as precisely as the rest, or at all. */
export function coverageNotes(n: { totalsOnly: number; totalsOutside: number; olderChats: number; noTokens: number }): string[] {
  const some = (count: number, thing: string) => `${num.format(count)} ${thing}${count === 1 ? "" : "s"}`;
  const notes: string[] = [];
  if (n.totalsOnly) {
    notes.push(
      `Less precise: Copilot kept only a total for ${some(n.totalsOnly, "session")}. The whole session counts on the day it ended. ` +
        "If Copilot left cache writes out of a total, they count as ordinary input: Watershed electricity stays the same, and Couch and ClaudeCarbon come out slightly low.",
    );
  }
  if (n.totalsOutside) notes.push(`Not included: ${some(n.totalsOutside, "Copilot session")} active on these dates but ended outside them. Copilot kept only a total, which counts on the day the session ended.`);
  if (n.olderChats) notes.push(`Not included: ${some(n.olderChats, "VS Code chat")} from its older chat engine. VS Code did not record their full token use.`);
  if (n.noTokens) notes.push(`Not included: ${some(n.noTokens, "Copilot session")} with no token data.`);
  return notes;
}

const allTokens = (t: TokenCounts) => TOKEN_TYPES.reduce((a, k) => a + t[k], 0);

export type AssumedModels = { models: { model: string; family: Family }[]; note: string };

/** The models ClaudeCarbon has no factor for and their share of the tokens, or undefined if there are none. */
export function assumedModels(groups: GroupedCounts): AssumedModels | undefined {
  const entries = Object.values(groups).flatMap((g) => Object.entries(g));
  const models = assumedFamilies(entries.map(([m]) => m));
  if (!models.length) return undefined;
  const names = new Set(models.map((m) => m.model));
  const sum = (es: typeof entries) => es.reduce((a, [, t]) => a + allTokens(t), 0);
  const total = sum(entries);
  const percent = total ? (100 * sum(entries.filter(([m]) => names.has(m)))) / total : 0;
  const share = percent < 0.1 ? "less than 0.1%" : `${percent.toFixed(1)}%`;
  return {
    models,
    note: `ClaudeCarbon has factors only for Claude haiku, sonnet and opus. Other models are ${share} of these tokens, and each counts as one of those three. This mapping is this project's assumption, not ClaudeCarbon's.`,
  };
}

export type ToolRow = { name: string; tokens: number; kwh: { min: number; max: number }; total_loc: { min: number; max: number } };

/** Tokens and the range of the methods for each tool; empty when there is only one tool. */
export function toolRows(byTool: GroupedCounts, opts: MethodOptions): ToolRow[] {
  const blocks = buildReport(byTool, opts);
  if (blocks.length < 2) return [];
  return blocks.map(({ key, tokens, results }) => ({
    name: TOOL_NAMES[key as Tool],
    tokens: allTokens(tokens),
    kwh: range(results, "kwh")!,
    total_loc: range(results, "total_loc")!,
  }));
}

function formatTools(rows: ToolRow[]): string {
  const w = Math.max(...rows.map((r) => r.name.length));
  const cells = (name: string, ...rest: string[]) => name.padEnd(w) + rest.map((c) => "  " + c.padStart(18)).join("");
  return [
    "\n== by tool, lowest to highest method ==",
    cells("tool", "tokens", QUANTITY_LABELS.kwh, QUANTITY_LABELS.total_loc),
    ...rows.map((r) => cells(r.name, num.format(r.tokens), `${fmt(r.kwh.min)}-${fmt(r.kwh.max)}`, `${fmt(r.total_loc.min)}-${fmt(r.total_loc.max)}`)),
  ].join("\n");
}

const num = new Intl.NumberFormat("en-US");
const fmt = (v: number | undefined) =>
  v === undefined ? "-" : v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function formatBlock({ key, tokens, results, sweep }: ReportBlock): string {
  const lines = [`\n== ${key} ==`];
  lines.push("tokens  " + TOKEN_TYPES.map((t) => `${t}: ${num.format(tokens[t])}`).join("  "));
  const w = Math.max(...Object.keys(results).map((m) => m.length), SWEEP_LABEL.length);
  lines.push("method".padEnd(w) + "  " + QUANTITIES.map((q) => QUANTITY_LABELS[q].padStart(12)).join("  "));
  for (const [name, r] of Object.entries(results)) {
    lines.push(name.padEnd(w) + "  " + QUANTITIES.map((q) => fmt(r[q]).padStart(12)).join("  "));
  }
  // Lowest to highest across the methods that cover each quantity.
  const rangeRow = (label: string, rangeOf: (q: Quantity) => { min: number; max: number } | undefined) =>
    label.padEnd(w) +
    "  " +
    QUANTITIES.map((q) => {
      const r = rangeOf(q);
      return (r ? `${fmt(r.min)}-${fmt(r.max)}` : "-").padStart(12);
    }).join("  ");
  lines.push(rangeRow("range", (q) => range(results, q)));
  lines.push(rangeRow(SWEEP_LABEL, (q) => sweepRange(sweep, q)));
  return lines.join("\n");
}

export function formatReport(blocks: ReportBlock[], groups: GroupedCounts, opts: MethodOptions, { byTool = {}, notes = [] }: ReportContext = {}): string {
  const out = blocks.map(formatBlock);
  const tools = toolRows(byTool, opts);
  if (tools.length) out.push(formatTools(tools));
  out.push(
    `\nWatershed cache treatment: ${opts.cache}. kg = kgCO2e; '-' = not covered by the method. ` +
      "total loc = operational (location-based) + embodied + training. " +
      "Watershed is the reference figure: the only method with embodied, training and market-based emissions.",
  );
  out.push(
    `Read the last row as the uncertainty. It recomputes every method with a cache read counted as ${CACHE_READ_SWEEP.low} to ${CACHE_READ_SWEEP.high} of an input token. ` +
      `No provider has published the real value, and the methods all assume ${CACHE_READ_SWEEP.central}, so the first range is too narrow.` +
      (opts.cache === "full" ? " With --cache full, Watershed counts cache reads as full input and does not vary." : ""),
  );
  const assumed = assumedModels(groups);
  if (assumed) out.push(["\n" + assumed.note, ...assumed.models.map((m) => `  ${m.model} counts as ${m.family}`)].join("\n"));
  if (notes.length) out.push("", ...notes);
  return out.join("\n");
}

/** One CSV row per group and method, columns as the Python tool wrote them. */
export function csvRows(blocks: ReportBlock[], by: GroupBy): string {
  const header = [by, "method", ...TOKEN_TYPES, ...QUANTITIES];
  const rows = [header.join(",")];
  for (const { key, tokens, results } of blocks) {
    for (const [name, r] of Object.entries(results)) {
      rows.push([key, name, ...TOKEN_TYPES.map((t) => tokens[t]), ...QUANTITIES.map((q) => r[q] ?? "")].join(","));
    }
  }
  return rows.join("\n") + "\n";
}
