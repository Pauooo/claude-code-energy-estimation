/**
 * Personal footprint as one self-contained HTML page: no scripts, no network,
 * charts drawn as inline SVG. Weeks start on Monday (UTC).
 */
import { family } from "../methods/claudecarbon.ts";
import { QUANTITIES, range, runMethods, sumModels, TOKEN_TYPES } from "../methods/index.ts";
import type { CountsByModel, Estimates, MethodOptions, TokenCounts } from "../methods/index.ts";
import { QUANTITY_LABELS } from "./report.ts";
import type { GroupedCounts } from "./store.ts";

/** Monday of the day's week, as YYYY-MM-DD. */
export function weekOf(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** Merge per-day counts into per-week counts. */
export function byWeek(days: GroupedCounts): Record<string, CountsByModel> {
  const weeks: Record<string, CountsByModel> = {};
  for (const [day, models] of Object.entries(days)) {
    const w = (weeks[weekOf(day)] ??= {});
    for (const [model, c] of Object.entries(models)) {
      const t = (w[model] ??= { input: 0, output: 0, cache_write: 0, cache_read: 0 });
      for (const k of TOKEN_TYPES) t[k] += c[k];
    }
  }
  return weeks;
}

const COLORS = ["#2f6f4f", "#7fb069", "#e6aa68", "#ca3c25", "#4c6085", "#9a8c98", "#5c946e", "#d1b490"];
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const short = (v: number) =>
  v >= 1e9 ? `${(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(1)}k` : v.toPrecision(3);
const two = (v: number | undefined) => (v === undefined ? "–" : v.toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 2 }));

type Series = { name: string; values: number[]; color?: string };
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

function legend(series: Series[]): string {
  return `<p class="legend">${series.map((s, i) => `<span><i style="background:${colorOf(s, i)}"></i>${esc(s.name)}</span>`).join("")}</p>`;
}

function stackedBars(labels: string[], series: Series[]): string {
  const totals = labels.map((_, i) => series.reduce((a, s) => a + s.values[i], 0));
  const max = Math.max(...totals, 1e-12);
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
  return `<svg viewBox="0 0 ${W} ${H}">${axes(labels, max)}${rects}</svg>${legend(series)}`;
}

function lines(labels: string[], series: Series[]): string {
  const max = Math.max(...series.flatMap((s) => s.values), 1e-12);
  const ih = H - PAD.t - PAD.b;
  const iw = (W - PAD.l - PAD.r) / Math.max(1, labels.length);
  const paths = series
    .map((s, j) => {
      const pts = s.values.map((v, i) => `${PAD.l + iw * (i + 0.5)},${PAD.t + ih * (1 - v / max)}`).join(" ");
      return `<polyline points="${pts}" fill="none" stroke="${colorOf(s, j)}" stroke-width="2"/>`;
    })
    .join("");
  return `<svg viewBox="0 0 ${W} ${H}">${axes(labels, max)}${paths}</svg>${legend(series)}`;
}

function totalsTable(results: Estimates): string {
  const head = `<tr><th>method</th>${QUANTITIES.map((q) => `<th>${QUANTITY_LABELS[q]}</th>`).join("")}</tr>`;
  const rows = Object.entries(results).map(
    ([name, r]) => `<tr><td>${esc(name)}</td>${QUANTITIES.map((q) => `<td>${two(r[q])}</td>`).join("")}</tr>`,
  );
  const rangeRow = `<tr class="range"><td>range</td>${QUANTITIES.map((q) => {
    const r = range(results, q);
    return `<td>${r ? `${two(r.min)} – ${two(r.max)}` : "–"}</td>`;
  }).join("")}</tr>`;
  return `<table>${head}${rows.join("")}${rangeRow}</table>`;
}

export function renderHtml(days: GroupedCounts, opts: MethodOptions, generatedAt = new Date()): string {
  const weeks = byWeek(days);
  const labels = Object.keys(weeks).sort();
  const all: CountsByModel = {};
  for (const w of Object.values(weeks)) {
    for (const [m, t] of Object.entries(w)) {
      const a = (all[m] ??= { input: 0, output: 0, cache_write: 0, cache_read: 0 });
      for (const k of TOKEN_TYPES) a[k] += t[k];
    }
  }
  const totals = runMethods(all, opts);
  const tok: TokenCounts = sumModels(all);
  const perWeek = labels.map((w) => runMethods(weeks[w], opts));
  const methods = Object.keys(totals);

  const tokenSeries: Series[] = TOKEN_TYPES.map((t) => ({ name: t, values: labels.map((w) => sumModels(weeks[w])[t]) }));
  const co2Series: Series[] = methods
    .filter((m) => totals[m].total_loc !== undefined)
    .map((m) => ({ name: m, values: perWeek.map((r) => r[m].total_loc ?? 0), color: COLORS[methods.indexOf(m) % COLORS.length] }));
  const kwhSeries: Series[] = methods.map((m) => ({ name: m, values: perWeek.map((r) => r[m].kwh ?? 0) }));
  const families = ["opus", "sonnet", "haiku"] as const;
  const mixSeries: Series[] = families.map((f) => ({
    name: f,
    values: labels.map((w) => {
      const entries = Object.entries(weeks[w]);
      const sum = (es: typeof entries) => es.reduce((a, [, t]) => a + TOKEN_TYPES.reduce((b, k) => b + t[k], 0), 0);
      const total = sum(entries);
      return total ? (100 * sum(entries.filter(([m]) => family(m) === f))) / total : 0;
    }),
  }));

  const first = Object.keys(days).sort()[0] ?? "–";
  const last = Object.keys(days).sort().at(-1) ?? "–";
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>My Claude Code footprint</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;max-width:820px;margin:2rem auto;padding:0 1rem;color:#1d2a22}
h1{font-size:1.5rem}h2{font-size:1.1rem;margin-top:2rem}
svg{width:100%;height:auto;font-size:11px;fill:#555}
table{border-collapse:collapse;font-size:13px;width:100%}td,th{padding:4px 6px;border-bottom:1px solid #e3e3e3;text-align:right}
td:first-child,th:first-child{text-align:left}.range td{font-weight:600}
.legend span{margin-right:1rem;font-size:13px}.legend i{display:inline-block;width:10px;height:10px;margin-right:4px}
.note{color:#666;font-size:13px}
</style></head><body>
<h1>My Claude Code footprint</h1>
<p>${esc(first)} to ${esc(last)} (UTC). Tokens: ${TOKEN_TYPES.map((t) => `${t} ${short(tok[t])}`).join(", ")}.</p>
<h2>Totals per method</h2>
${totalsTable(totals)}
<p class="note">kg = kgCO2e, – = not covered by the method. Watershed is the reference figure: the only method with embodied, training and market-based emissions. Watershed cache treatment: ${opts.cache}.</p>
<h2>Tokens per week</h2>
${stackedBars(labels, tokenSeries)}
<h2>Electricity per week (kWh)</h2>
${lines(labels, kwhSeries)}
<h2>Emissions per week (kgCO2e, location-based, incl. embodied and training)</h2>
${lines(labels, co2Series)}
<p class="note">Couch estimates electricity only, so it is absent here.</p>
<h2>Model mix (% of tokens)</h2>
${stackedBars(labels, mixSeries)}
<p class="note">Models whose name contains none of opus, sonnet, haiku are left out of the mix. Generated ${esc(generatedAt.toISOString())}. Data never left this machine.</p>
</body></html>
`;
}
