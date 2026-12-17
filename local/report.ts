/** Estimates per group (total, day or model) as text and CSV rows. */
import { unknownModels } from "../methods/claudecarbon.ts";
import { CACHE_READ_SWEEP, QUANTITIES, range, runMethods, sumModels, sweepCacheRead, sweepRange, TOKEN_TYPES } from "../methods/index.ts";
import type { Estimates, MethodOptions, Quantity, Sweep, TokenCounts } from "../methods/index.ts";
import type { GroupBy, GroupedCounts } from "./store.ts";

export const QUANTITY_LABELS: Record<Quantity, string> = {
  kwh: "kWh",
  op_loc: "op loc kg",
  op_mkt: "op mkt kg",
  embodied: "embodied kg",
  training: "training kg",
  total_loc: "total loc kg",
};

export type ReportBlock = { key: string; tokens: TokenCounts; results: Estimates; sweep: Sweep };

/** Name of the row that gives the range over the cache-read sweep. */
export const SWEEP_LABEL = `range, cache read ${CACHE_READ_SWEEP.low}-${CACHE_READ_SWEEP.high}x`;

export function buildReport(groups: GroupedCounts, opts: MethodOptions): ReportBlock[] {
  return Object.keys(groups)
    .sort()
    .map((key) => ({ key, tokens: sumModels(groups[key]), results: runMethods(groups[key], opts), sweep: sweepCacheRead(groups[key], opts) }));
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

export function formatReport(blocks: ReportBlock[], groups: GroupedCounts, opts: MethodOptions): string {
  const out = blocks.map(formatBlock);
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
  const unknown = claudecarbonUnknown(groups);
  if (unknown.length) out.push(`ClaudeCarbon used sonnet factors for: ${unknown.join(", ")}`);
  return out.join("\n");
}

/** Models across all groups for which ClaudeCarbon falls back to sonnet factors. */
export function claudecarbonUnknown(groups: GroupedCounts): string[] {
  return unknownModels(new Set(Object.values(groups).flatMap((g) => Object.keys(g))));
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
