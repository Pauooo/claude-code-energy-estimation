// Compares the pipeline's token totals for one team with the transcripts of
// the same sessions, per model and token type.
//
// CLI: node tools/reconcile.ts --team NAME TRANSCRIPT...
//      exits 1 if any difference is above 1%.
//
// Use a team name nobody else uses (OTEL_RESOURCE_ATTRIBUTES=team=<name>) for
// the session you check, so the pipeline side holds only that session. Pass
// the main transcript and its subagent transcripts. Telemetry may count
// requests transcripts lack (for example auxiliary requests): explain any
// excess on the pipeline side instead of ignoring it.

import { parseArgs } from "node:util";
import { rowsFromTranscript } from "../local/transcripts.ts";
import { TOKEN_TYPES } from "../methods/index.ts";
import { PROMETHEUS, query } from "./e2e.ts";

/** { model: { token_type: count } } */
export type Totals = Record<string, Record<string, number>>;
export type Row = [model: string, tokenType: string, transcript: number, pipeline: number, relativeDifference: number];

/** One row per model and token type present on either side; difference relative to the transcript. */
export function compare(expected: Totals, actual: Totals): Row[] {
  const models = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort();
  const rows: Row[] = [];
  for (const model of models) {
    for (const t of TOKEN_TYPES) {
      const e = expected[model]?.[t] ?? 0;
      const a = actual[model]?.[t] ?? 0;
      if (e === 0 && a === 0) continue;
      rows.push([model, t, e, a, e === 0 ? 1 : Math.abs(a - e) / e]);
    }
  }
  return rows;
}

/** Totals from transcripts, each request counted once with its largest counts. */
export function transcriptTotals(paths: string[]): Totals {
  const requests = new Map<string, { model: string; tokens: Record<string, number> }>();
  for (const p of paths) {
    for (const r of rowsFromTranscript(p)) {
      if (!r.model || r.model === "<synthetic>") continue;
      const prev = requests.get(r.requestId);
      const tokens = { ...r.tokens } as Record<string, number>;
      if (prev) for (const t of TOKEN_TYPES) tokens[t] = Math.max(tokens[t], prev.tokens[t]);
      requests.set(r.requestId, { model: r.model, tokens });
    }
  }
  const totals: Totals = {};
  for (const { model, tokens } of requests.values()) {
    const m = (totals[model] ??= {});
    for (const t of TOKEN_TYPES) m[t] = (m[t] ?? 0) + tokens[t];
  }
  return totals;
}

export async function pipelineTotals(team: string): Promise<Totals> {
  const samples = await query(`sum by (model, token_type) (sum_over_time(ai_tokens_increment{team="${team}"}[7d]))`);
  const totals: Totals = {};
  for (const s of samples) (totals[s.labels.model] ??= {})[s.labels.token_type] = s.value;
  return totals;
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { team: { type: "string" } } });
  if (!values.team || !positionals.length) {
    console.error("usage: node tools/reconcile.ts --team NAME TRANSCRIPT...");
    process.exit(2);
  }
  const rows = compare(transcriptTotals(positionals), await pipelineTotals(values.team));
  console.log(`model                     type          transcript      pipeline   diff   (pipeline: ${PROMETHEUS})`);
  for (const [model, t, e, a, d] of rows) {
    console.log(`${model.padEnd(26)}${t.padEnd(12)}${String(e).padStart(12)}${String(a).padStart(14)}${(d * 100).toFixed(2).padStart(7)}%`);
  }
  const over = rows.filter((r) => r[4] > 0.01);
  console.log(over.length ? `${over.length} row(s) differ by more than 1%` : "all within 1%");
  process.exit(over.length ? 1 : 0);
}
