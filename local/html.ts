/**
 * Personal footprint as one self-contained HTML page: no scripts, no network,
 * charts drawn as inline SVG. One bar per day with usage, or per week
 * (weeks start on Monday, UTC).
 */
import * as claudecarbon from "../methods/claudecarbon.ts";
import { WH_PER_MTOK } from "../methods/couch.ts";
import { CACHE_WEIGHTS, VARIANTS } from "../methods/watershed.ts";
import {
  EV_KWH_PER_KM, EV_NOTE, FRIDGE_KWH_PER_DAY, FRIDGE_NOTE, PARIS_STRASBOURG_KG, PARIS_STRASBOURG_NOTE, TGV_KG_PER_KM, TGV_NOTE,
} from "../methods/comparisons.ts";
import {
  CACHE_READ_SWEEP, QUANTITIES, range, runMethods, sumModels, SWEEP_POINTS, sweepCacheRead, sweepRange, TOKEN_TYPES,
} from "../methods/index.ts";
import type { CountsByModel, Estimates, MethodOptions, Quantity, Sweep, TokenCounts } from "../methods/index.ts";
import { assumedModels, QUANTITY_LABELS, SWEEP_LABEL, TOOL_NAMES, toolRows } from "./report.ts";
import type { ReportContext, ToolRow } from "./report.ts";
import type { GroupedCounts, Tool } from "./store.ts";

/** Monday of the day's week, as YYYY-MM-DD. */
export function weekOf(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

export type Period = "day" | "week";

/** Merge per-day counts into per-period counts, keyed by the period's first day. */
export function byPeriod(days: GroupedCounts, per: Period): Record<string, CountsByModel> {
  const periods: Record<string, CountsByModel> = {};
  for (const [day, models] of Object.entries(days)) {
    const p = (periods[per === "week" ? weekOf(day) : day] ??= {});
    for (const [model, c] of Object.entries(models)) {
      const t = (p[model] ??= { input: 0, output: 0, cache_write: 0, cache_read: 0 });
      for (const k of TOKEN_TYPES) t[k] += c[k];
    }
  }
  return periods;
}

const COLORS = ["#2f6f4f", "#7fb069", "#e6aa68", "#ca3c25", "#4c6085", "#9a8c98", "#5c946e", "#d1b490"];
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const short = (v: number) =>
  v >= 1e9 ? `${(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(1)}k` : v.toPrecision(3);
const two = (v: number | undefined) => (v === undefined ? "–" : v.toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 2 }));

/** Low and high value in each period, drawn as a vertical bar through the average. */
type Band = { low: number[]; high: number[] };
type Series = { name: string; values: number[]; color?: string; band?: Band };
const AVERAGE_COLOR = "#1d2a22";
/** An everyday value drawn as a flat line across a chart. */
type Reference = { name: string; value: number; unit: string };
const REFERENCE_COLOR = "#7b2fd0";

/** Mean of the methods, period by period. */
function averageOf(series: Series[]): Series {
  const n = series.length;
  const values = (series[0]?.values ?? []).map((_, i) => series.reduce((a, s) => a + s.values[i], 0) / n);
  return { name: "average of methods", values, color: AVERAGE_COLOR };
}

/** The same value in every period: the mean of the period totals. */
function periodAverage(series: Series[], periods: number, per: Period): Series {
  const total = series.reduce((a, s) => a + s.values.reduce((b, v) => b + v, 0), 0);
  return { name: per === "week" ? "weekly average" : "daily average", values: Array(periods).fill(periods ? total / periods : 0), color: AVERAGE_COLOR };
}

const num = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 3 });

/** How each method gets the plotted figure, built from the factors in methods/. */
function methodNotes(quantity: "kwh" | "total_loc", opts: MethodOptions): string {
  const cc = claudecarbon;
  const cw = CACHE_WEIGHTS[opts.cache];
  const prompt = `input + ${num(cw.cache_write)} × cache write + ${num(cw.cache_read)} × cache read`;
  const ccTokens = `(input + output + ${num(cc.TOKEN_WEIGHT.cache_write)} × cache write + ${num(cc.TOKEN_WEIGHT.cache_read)} × cache read)`;
  const ccJoules = Object.entries(cc.J_PER_TOKEN).map(([f, j]) => `${f} ${num(j)}`).join(", ");
  const items: [string, string][] = [];
  if (quantity === "kwh") {
    items.push(["couch", `tokens × Wh per million tokens: input ${WH_PER_MTOK.input}, output ${WH_PER_MTOK.output}, cache write ${WH_PER_MTOK.cache_write}, cache read ${WH_PER_MTOK.cache_read}. Same for every model, no data-centre overhead.`]);
    items.push(["claudecarbon", `${ccTokens} × joules per token for the model family (${ccJoules}; other models count as one of these, listed under Model mix) × PUE ${cc.PUE}.`]);
    for (const [name, v] of Object.entries(VARIANTS)) {
      items.push([name, `(prompt tokens × ${v.ei_in} + output × ${v.ei_out}) Wh per million tokens × PUE ${v.pue}. Prompt tokens = ${prompt}.`]);
    }
  } else {
    items.push(["claudecarbon", `electricity × ${cc.GRID} gCO2e/kWh (US grid average). No hardware manufacturing, no training.`]);
    for (const [name, v] of Object.entries(VARIANTS)) {
      items.push([name, `electricity × ${opts.grid ?? v.grid} gCO2e/kWh, plus ${num(v.e_emb)} kg (hardware manufacturing) and ${num(v.e_train)} kg (model training) per million prompt and output tokens. Prompt tokens = ${prompt}.`]);
    }
  }
  items.push(["average of methods", "the plain mean of the methods above. It is not more accurate than any one of them; it shows the middle of the range."]);
  return `<ul class="note">${items.map(([n, t]) => `<li><b>${esc(n)}</b>: ${esc(t)}</li>`).join("")}</ul>`;
}
const colorOf = (s: Series, i: number) => s.color ?? COLORS[i % COLORS.length];

const W = 760, H = 260, PAD = { l: 56, r: 12, t: 12, b: 40 };

function axes(labels: string[], max: number): string {
  const ih = H - PAD.t - PAD.b;
  const ticks = [0, 0.5, 1].map((f) => {
    const y = PAD.t + ih * (1 - f);
    return `<line x1="${PAD.l}" x2="${W - PAD.r}" y1="${y}" y2="${y}" stroke="#ddd"/><text x="${PAD.l - 6}" y="${y + 4}" text-anchor="end">${short(max * f)}</text>`;
  });
  const step = Math.max(1, Math.ceil(labels.length / 10));
  const iw = (W - PAD.l - PAD.r) / Math.max(1, labels.length);
  const xl = labels
    .map((l, i) => (i % step ? "" : `<text x="${PAD.l + iw * (i + 0.5)}" y="${H - PAD.b + 16}" text-anchor="middle">${l.slice(5)}</text>`))
    .join("");
  return ticks.join("") + xl;
}

function legend(series: Series[], average?: Series, reference?: Reference): string {
  const line = average ? `<span><i class="line" style="background:${AVERAGE_COLOR}"></i>${esc(average.name)}</span>` : "";
  const ref = reference ? `<span><i class="ref"></i>${esc(reference.name)}</span>` : "";
  return `<p class="legend">${series.map((s, i) => `<span><i style="background:${colorOf(s, i)}"></i>${esc(s.name)}</span>`).join("")}${line}${ref}</p>`;
}

/** A sentence above the chart: the reference, and the average and busiest period as multiples of it. */
function referenceCaption(reference: Reference, average: Series, per: string): string {
  const mean = average.values.reduce((a, v) => a + v, 0) / Math.max(1, average.values.length);
  const times = (v: number) => `${(v / reference.value).toFixed(1)} times`;
  return `<p class="ref"><i class="ref"></i>Purple line: ${esc(reference.name)} (${reference.value.toFixed(2)} ${reference.unit}). On average a ${per} here used ${times(mean)} that, and the busiest ${per} ${times(Math.max(...average.values))}.</p>`;
}

/** The reference as a shaded band from zero up to a thick dashed line, drawn behind the bars. */
function referenceBand(reference: Reference, max: number): string {
  const ih = H - PAD.t - PAD.b;
  const y = PAD.t + ih * (1 - reference.value / max);
  const title = `<title>${esc(reference.name)}: ${short(reference.value)}</title>`;
  return `<rect x="${PAD.l}" y="${y}" width="${W - PAD.l - PAD.r}" height="${PAD.t + ih - y}" fill="${REFERENCE_COLOR}" fill-opacity="0.12">${title}</rect>`
    + `<line x1="${PAD.l}" x2="${W - PAD.r}" y1="${y}" y2="${y}" stroke="${REFERENCE_COLOR}" stroke-width="3" stroke-dasharray="8 4">${title}</line>`;
}

/** The average as a line over the bars, a dot and its value in each period. */
function averageLine(labels: string[], average: Series, max: number): string {
  const ih = H - PAD.t - PAD.b;
  const iw = (W - PAD.l - PAD.r) / Math.max(1, labels.length);
  const y = (v: number) => PAD.t + ih * (1 - v / max);
  const pts = average.values.map((v, i) => [PAD.l + iw * (i + 0.5), y(v)] as const);
  const flat = average.values.every((v) => v === average.values[0]);
  const dots = pts
    .map(([x, cy], i) => `<circle cx="${x}" cy="${cy}" r="3.5" fill="${AVERAGE_COLOR}"><title>${esc(labels[i])} ${esc(average.name)}: ${short(average.values[i])}</title></circle>${flat && i < pts.length - 1 ? "" : `<text x="${x}" y="${cy - 8}" text-anchor="middle" class="avg">${short(average.values[i])}</text>`}`)
    .join("");
  const { band } = average;
  const whiskers = band
    ? pts.map(([x], i) => `<line x1="${x}" x2="${x}" y1="${y(band.low[i])}" y2="${y(band.high[i])}" stroke="${AVERAGE_COLOR}" stroke-width="2"><title>${esc(labels[i])} ${esc(average.name)}, cache read ${CACHE_READ_SWEEP.low}–${CACHE_READ_SWEEP.high}×: ${short(band.low[i])} – ${short(band.high[i])}</title></line>`).join("")
    : "";
  return `${whiskers}<polyline points="${pts.map((p) => p.join(",")).join(" ")}" fill="none" stroke="${AVERAGE_COLOR}" stroke-width="2" stroke-dasharray="5 3"/>${dots}`;
}

function stackedBars(labels: string[], series: Series[], average?: Series): string {
  const totals = labels.map((_, i) => series.reduce((a, s) => a + s.values[i], 0));
  const max = Math.max(...totals, ...(average?.values ?? []), 1e-12);
  const ih = H - PAD.t - PAD.b;
  const iw = (W - PAD.l - PAD.r) / Math.max(1, labels.length);
  let rects = "";
  labels.forEach((label, i) => {
    let y = PAD.t + ih;
    series.forEach((s, j) => {
      const h = (s.values[i] / max) * ih;
      y -= h;
      rects += `<rect x="${PAD.l + iw * i + iw * 0.15}" y="${y}" width="${iw * 0.7}" height="${h}" fill="${colorOf(s, j)}"><title>${esc(label)} ${esc(s.name)}: ${short(s.values[i])}</title></rect>`;
    });
  });
  const avg = average ? averageLine(labels, average, max) : "";
  return `<svg viewBox="0 0 ${W} ${H}">${axes(labels, max)}${rects}${avg}</svg>${legend(series, average)}`;
}

/** One bar per series side by side in each slot: for alternatives that must not be added up, like methods. */
function groupedBars(labels: string[], series: Series[], average?: Series, reference?: Reference): string {
  const max = Math.max(...series.flatMap((s) => s.values), ...(average?.band?.high ?? []), reference?.value ?? 0, 1e-12);
  const ih = H - PAD.t - PAD.b;
  const iw = (W - PAD.l - PAD.r) / Math.max(1, labels.length);
  const bw = (iw * 0.8) / Math.max(1, series.length);
  let rects = "";
  labels.forEach((label, i) => {
    series.forEach((s, j) => {
      const h = (s.values[i] / max) * ih;
      rects += `<rect x="${PAD.l + iw * i + iw * 0.1 + bw * j}" y="${PAD.t + ih - h}" width="${bw}" height="${h}" fill="${colorOf(s, j)}"><title>${esc(label)} ${esc(s.name)}: ${short(s.values[i])}</title></rect>`;
    });
  });
  const avg = average ? averageLine(labels, average, max) : "";
  const ref = reference ? referenceBand(reference, max) : "";
  return `<svg viewBox="0 0 ${W} ${H}">${axes(labels, max)}${ref}${rects}${avg}</svg>${legend(series, average, reference)}`;
}

/** Mean of the methods that cover the quantity, or undefined if none does. */
function methodMean(results: Estimates, quantity: "kwh" | "total_loc"): number | undefined {
  const values = Object.values(results).flatMap((r) => (r[quantity] === undefined ? [] : [r[quantity]]));
  return values.length ? values.reduce((a, v) => a + v, 0) / values.length : undefined;
}

/** The totals restated as distances: an electric car for the electricity, the TGV for the emissions. */
function everydayTerms(results: Estimates): string {
  const kwh = methodMean(results, "kwh");
  const kg = methodMean(results, "total_loc");
  const km = (v: number) => `${Math.round(v).toLocaleString("en-US")} km`;
  const items = [
    kwh === undefined ? "" : `<li>Electricity, ${two(kwh)} kWh on average across the methods: the same as driving <b>${km(kwh / EV_KWH_PER_KM)}</b> in an electric car, at ${esc(EV_NOTE)}.</li>`,
    kg === undefined ? "" : `<li>Emissions, ${two(kg)} kgCO2e on average across the methods: the same as <b>${km(kg / TGV_KG_PER_KM)}</b> by TGV for one passenger, at ${esc(TGV_NOTE)}.</li>`,
  ];
  return `<ul>${items.join("")}</ul>`;
}

function totalsTable(results: Estimates, sweep: Sweep): string {
  const head = `<tr><th>method</th>${QUANTITIES.map((q) => `<th>${QUANTITY_LABELS[q]}</th>`).join("")}</tr>`;
  const rows = Object.entries(results).map(
    ([name, r]) => `<tr><td>${esc(name)}</td>${QUANTITIES.map((q) => `<td>${two(r[q])}</td>`).join("")}</tr>`,
  );
  const rangeRow = (label: string, rangeOf: (q: Quantity) => { min: number; max: number } | undefined) =>
    `<tr class="range"><td>${esc(label)}</td>${QUANTITIES.map((q) => {
      const r = rangeOf(q);
      return `<td>${r ? `${two(r.min)} – ${two(r.max)}` : "–"}</td>`;
    }).join("")}</tr>`;
  return `<table>${head}${rows.join("")}${rangeRow("range", (q) => range(results, q))}${rangeRow(SWEEP_LABEL, (q) => sweepRange(sweep, q))}</table>`;
}

/** Electricity and emissions of each method at each cache-read weight of the sweep. */
function sweepTable(sweep: Sweep): string {
  const quantities = ["kwh", "total_loc"] as const;
  const head = quantities.flatMap((q) => SWEEP_POINTS.map((p) => `<th>${QUANTITY_LABELS[q]} at ${CACHE_READ_SWEEP[p]}×</th>`)).join("");
  const rows = Object.keys(sweep.central).map(
    (m) => `<tr><td>${esc(m)}</td>${quantities.flatMap((q) => SWEEP_POINTS.map((p) => `<td>${two(sweep[p][m][q])}</td>`)).join("")}</tr>`,
  );
  return `<table><tr><th>method</th>${head}</tr>${rows.join("")}</table>`;
}

function toolsTable(rows: ToolRow[]): string {
  const span = (r: { min: number; max: number }) => `${two(r.min)} – ${two(r.max)}`;
  const body = rows.map((r) => `<tr><td>${esc(r.name)}</td><td>${short(r.tokens)}</td><td>${span(r.kwh)}</td><td>${span(r.total_loc)}</td></tr>`);
  return `<h2>By tool</h2>
<table><tr><th>tool</th><th>tokens</th><th>${QUANTITY_LABELS.kwh}</th><th>${QUANTITY_LABELS.total_loc}</th></tr>${body.join("")}</table>
<p class="note">Electricity and emissions: lowest to highest method.</p>`;
}

export function renderHtml(
  days: GroupedCounts,
  opts: MethodOptions,
  per: Period = "day",
  { byTool = {}, notes = [] }: ReportContext = {},
  generatedAt = new Date(),
): string {
  const periods = byPeriod(days, per);
  const labels = Object.keys(periods).sort();
  const all: CountsByModel = {};
  for (const w of Object.values(periods)) {
    for (const [m, t] of Object.entries(w)) {
      const a = (all[m] ??= { input: 0, output: 0, cache_write: 0, cache_read: 0 });
      for (const k of TOKEN_TYPES) a[k] += t[k];
    }
  }
  const totals = runMethods(all, opts);
  const tok: TokenCounts = sumModels(all);
  const tokenTotal = TOKEN_TYPES.reduce((a, t) => a + tok[t], 0);
  const sweep = sweepCacheRead(all, opts);
  const perPeriod = labels.map((p) => runMethods(periods[p], opts));
  const sweepPerPeriod = labels.map((p) => sweepCacheRead(periods[p], opts));
  /** The average of the methods, with its band over the cache-read sweep. */
  const averageWithBand = (series: Series[], quantity: "kwh" | "total_loc"): Series => {
    const meanAt = (point: keyof Band) => sweepPerPeriod.map((s) => methodMean(s[point], quantity) ?? 0);
    return { ...averageOf(series), band: { low: meanAt("low"), high: meanAt("high") } };
  };
  const methods = Object.keys(totals);

  const tokenSeries: Series[] = TOKEN_TYPES.map((t) => ({ name: t, values: labels.map((p) => sumModels(periods[p])[t]) }));
  const co2Series: Series[] = methods
    .filter((m) => totals[m].total_loc !== undefined)
    .map((m) => ({ name: m, values: perPeriod.map((r) => r[m].total_loc ?? 0), color: COLORS[methods.indexOf(m) % COLORS.length] }));
  const kwhSeries: Series[] = methods.map((m, i) => ({ name: m, values: perPeriod.map((r) => r[m].kwh ?? 0), color: COLORS[i % COLORS.length] }));
  const kwhAverage = averageWithBand(kwhSeries, "kwh");
  const co2Average = averageWithBand(co2Series, "total_loc");
  const bandNote = `Vertical bars on it: the same average with cache reads counted at ${CACHE_READ_SWEEP.low}× to ${CACHE_READ_SWEEP.high}× of input.`;
  const families = ["opus", "sonnet", "haiku"] as const;
  const assumed = assumedModels(days);
  const assumedFamily = new Map(assumed?.models.map((m) => [m.model, m.family]));
  const mixOf = (name: string, included: (model: string) => boolean): Series => ({
    name,
    values: labels.map((p) => {
      const entries = Object.entries(periods[p]);
      const sum = (es: typeof entries) => es.reduce((a, [, t]) => a + TOKEN_TYPES.reduce((b, k) => b + t[k], 0), 0);
      const total = sum(entries);
      return total ? (100 * sum(entries.filter(([m]) => included(m)))) / total : 0;
    }),
  });
  const mixSeries = [
    ...families.map((f) => mixOf(f, (m) => !assumedFamily.has(m) && claudecarbon.family(m) === f)),
    ...families.map((f) => mixOf(`other, counted as ${f}`, (m) => assumedFamily.get(m) === f)),
  ].filter((s) => s.values.some((v) => v > 0));
  const tools = Object.keys(byTool).sort().map((t) => TOOL_NAMES[t as Tool]);
  const perTool = toolRows(byTool, opts);

  const fridge: Reference = per === "week"
    ? { name: "one EU fridge-freezer for a week", value: 7 * FRIDGE_KWH_PER_DAY, unit: "kWh" }
    : { name: "one EU fridge-freezer for a day", value: FRIDGE_KWH_PER_DAY, unit: "kWh" };
  const trip: Reference = { name: "Paris to Strasbourg by TGV", value: PARIS_STRASBOURG_KG, unit: "kgCO2e" };

  const first = Object.keys(days).sort()[0] ?? "–";
  const last = Object.keys(days).sort().at(-1) ?? "–";
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>My AI coding footprint</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;max-width:820px;margin:2rem auto;padding:0 1rem;color:#1d2a22}
h1{font-size:1.5rem}h2{font-size:1.1rem;margin-top:2rem}
svg{width:100%;height:auto;font-size:11px;fill:#555}
table{border-collapse:collapse;font-size:13px;width:100%}td,th{padding:4px 6px;border-bottom:1px solid #e3e3e3;text-align:right}
td:first-child,th:first-child{text-align:left}.range td{font-weight:600}
.legend span{margin-right:1rem;font-size:13px}.legend i{display:inline-block;width:10px;height:10px;margin-right:4px}.legend i.line{height:3px;width:16px;vertical-align:middle}p.ref{color:${REFERENCE_COLOR};font-weight:600;margin:.25rem 0}p.ref i.ref,.legend i.ref{display:inline-block;margin-right:6px;width:18px;height:8px;vertical-align:middle;background:${REFERENCE_COLOR}1f;border-top:3px dashed ${REFERENCE_COLOR}}text.avg{fill:#1d2a22;font-weight:600;paint-order:stroke;stroke:#fff;stroke-width:3px}
.note{color:#666;font-size:13px}ul.note{padding-left:1.2rem}ul.note li{margin:2px 0}
</style></head><body>
<h1>My AI coding footprint</h1>
${tools.length ? `<p>Tools covered: ${tools.join(", ")}.</p>` : ""}
<p>${esc(first)} to ${esc(last)} (UTC). Tokens: ${TOKEN_TYPES.map((t) => `${t} ${short(tok[t])}`).join(", ")}.</p>
${notes.length ? `<ul class="note">${notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
<h2>How each method estimates electricity</h2>
${methodNotes("kwh", opts)}
<h2>Totals per method</h2>
${totalsTable(totals, sweep)}
<p class="note">kg = kgCO2e, – = not covered by the method. Watershed is the reference figure: the only method with embodied, training and market-based emissions. Watershed cache treatment: ${opts.cache}.</p>
${perTool.length ? toolsTable(perTool) : ""}
<h2>How much the cache-read weight matters</h2>
<p>Cache reads are ${tokenTotal ? Math.round((100 * tok.cache_read) / tokenTotal) : 0}% of these tokens. No provider has published what one costs in energy. Every method assumes ${CACHE_READ_SWEEP.central}× a fresh input token, from Anthropic's prices, so the range between methods is too narrow. This table recomputes them at ${CACHE_READ_SWEEP.low}×, ${CACHE_READ_SWEEP.central}× and ${CACHE_READ_SWEEP.high}×.</p>
${sweepTable(sweep)}
<p class="note">The bracket comes from Hausfather, "The real energy use of agentic AI". Embodied and training emissions do not depend on this weight.${opts.cache === "full" ? " With cache treatment full, Watershed counts cache reads as full input, so its rows do not vary." : ""}</p>
<h2>In everyday terms</h2>
${everydayTerms(totals)}
<h2>Tokens per ${per}</h2>
${stackedBars(labels, tokenSeries, periodAverage(tokenSeries, labels.length, per))}
<p class="note">${per === "week" ? "Weeks start on Monday (UTC)" : "Only days with usage are shown (UTC)"}. Dashed line: average tokens per ${per === "week" ? "week" : "day with usage"} over the period.</p>
<h2>Electricity per ${per} (kWh)</h2>
${referenceCaption(fridge, kwhAverage, per)}
${groupedBars(labels, kwhSeries, kwhAverage, fridge)}
<p class="note">Dashed line: average of the ${kwhSeries.length} methods each ${per}. ${bandNote} The methods are explained at the top of the page. Purple band and line: ${fridge.value.toFixed(2)} kWh, ${esc(FRIDGE_NOTE)}${per === "week" ? ", over 7 days" : ""}.</p>
<h2>Emissions per ${per} (kgCO2e, location-based, incl. embodied and training)</h2>
${referenceCaption(trip, co2Average, per)}
${groupedBars(labels, co2Series, co2Average, trip)}
<p class="note">Dashed line: average of the ${co2Series.length} methods each ${per}. ${bandNote} Couch estimates electricity only, so it is absent here. Purple band and line: ${PARIS_STRASBOURG_KG} kgCO2e, ${esc(PARIS_STRASBOURG_NOTE)}.</p>
${methodNotes("total_loc", opts)}
<h2>Model mix (% of tokens)</h2>
${stackedBars(labels, mixSeries)}
${assumed ? `<p class="note">${esc(assumed.note)}</p>
<ul class="note">${assumed.models.map((m) => `<li>${esc(m.model)} counts as ${m.family}</li>`).join("")}</ul>` : ""}
<p class="note">Generated ${esc(generatedAt.toISOString())}. Data never left this machine.</p>
</body></html>
`;
}
