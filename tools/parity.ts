// Keeps the Prometheus rules in step with the TypeScript methods, which are
// the reference:
//   1. every factor in pipeline/rules/factors.rules.yml equals the constant in
//      methods/*.ts, none is missing and none is unknown;
//   2. the formulas in pipeline/rules/pipeline.rules.yml give the same
//      estimates as runMethods() for the same tokens (a generated promtool test).
//
// CLI: node tools/parity.ts        exit 1 on any difference

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as claudecarbon from "../methods/claudecarbon.ts";
import * as couch from "../methods/couch.ts";
import { QUANTITIES, runMethods, TOKEN_TYPES, type CountsByModel, type Estimates } from "../methods/index.ts";
import * as watershed from "../methods/watershed.ts";
import { REPO, run as promtool } from "./promtool.ts";

export const FACTORS = join(REPO, "pipeline", "rules", "factors.rules.yml");
const GENERATED = join(REPO, "pipeline", "tests", ".generated", "parity.test.yml");

export type Labels = Record<string, string>;
export type Factor = { record: string; labels: Labels; value: number };

/** One key per series: record name plus sorted labels. */
export const keyOf = (record: string, labels: Labels) =>
  `${record}{${Object.keys(labels).sort().map((k) => `${k}="${labels[k]}"`).join(",")}}`;

/**
 * Factors from a rules file. Throws, naming the line, for a rule that does not
 * have the three one-line keys record / expr: vector(<number>) / labels: {...},
 * and for a series defined twice.
 */
export function loadFactors(path: string): Map<string, Factor> {
  const lines = readFileSync(path, "utf8").split("\n");
  const out = new Map<string, Factor>();
  for (let i = 0; i < lines.length; i++) {
    const rec = lines[i].match(/^\s*- record:\s*(\S+)\s*$/);
    if (!rec) continue;
    const where = `${path}:${i + 1}`;
    const expr = lines[i + 1]?.match(/^\s*expr:\s*vector\((-?\d+(?:\.\d+)?(?:e-?\d+)?)\)\s*$/);
    const labels = lines[i + 2]?.match(/^\s*labels:\s*\{(.*)\}\s*$/);
    if (!expr || !labels) throw new Error(`${where}: expected expr: vector(<number>) and labels: { ... } on the next two lines`);
    const parsed: Labels = {};
    for (const pair of labels[1].split(",").map((p) => p.trim()).filter(Boolean)) {
      const m = pair.match(/^([a-z_]+):\s*([A-Za-z0-9_.-]+)$/);
      if (!m) throw new Error(`${where}: cannot read label "${pair}"`);
      parsed[m[1]] = m[2];
    }
    const key = keyOf(rec[1], parsed);
    if (out.has(key)) throw new Error(`${where}: ${key} is defined twice`);
    out.set(key, { record: rec[1], labels: parsed, value: Number(expr[1]) });
  }
  return out;
}

/** Every factor the rules need, with its value from the TypeScript methods. */
export function expectedFactors(): Factor[] {
  const f: Factor[] = [];
  const add = (record: string, labels: Labels, value: number) => f.push({ record, labels, value });
  for (const t of TOKEN_TYPES) add("ai_factor_wh_per_mtok", { method: "couch", token_type: t }, couch.WH_PER_MTOK[t]);

  for (const [fam, j] of Object.entries(claudecarbon.J_PER_TOKEN)) {
    add("ai_factor_j_per_token", { method: "claudecarbon", model_family: fam }, j);
  }
  add("ai_factor_pue", { method: "claudecarbon" }, claudecarbon.PUE);
  add("ai_factor_grid_g_per_kwh", { method: "claudecarbon", basis: "location" }, claudecarbon.GRID);
  for (const t of TOKEN_TYPES) {
    add("ai_factor_token_weight", { method: "claudecarbon", cache: "default", token_type: t }, claudecarbon.TOKEN_WEIGHT[t]);
  }

  for (const [cache, w] of Object.entries(watershed.CACHE_WEIGHTS)) {
    const weights = { input: 1, output: 1, ...w };
    for (const t of TOKEN_TYPES) {
      const token_class = t === "output" ? "output" : "input";
      add("ai_factor_token_weight", { method: "watershed", cache, token_type: t, token_class }, weights[t]);
    }
  }
  for (const [method, v] of Object.entries(watershed.VARIANTS)) {
    add("ai_factor_wh_per_mtok", { method, token_class: "input" }, v.ei_in);
    add("ai_factor_wh_per_mtok", { method, token_class: "output" }, v.ei_out);
    add("ai_factor_pue", { method }, v.pue);
    add("ai_factor_grid_g_per_kwh", { method, basis: "location" }, v.grid);
    add("ai_factor_grid_g_per_kwh", { method, basis: "market" }, v.grid); // market defaults to location
    add("ai_factor_embodied_kg_per_mtok", { method }, v.e_emb);
    add("ai_factor_training_kg_per_mtok", { method }, v.e_train);
  }
  return f;
}

/** Differences between a factors file and the TypeScript methods; empty when they agree. */
export function compareFactors(actual: Map<string, Factor>): string[] {
  const problems: string[] = [];
  const expected = new Map(expectedFactors().map((f) => [keyOf(f.record, f.labels), f]));
  for (const [key, e] of expected) {
    const a = actual.get(key);
    if (!a) problems.push(`missing: ${key} (methods: ${e.value})`);
    else if (Math.abs(a.value - e.value) > 1e-12 * Math.max(1, Math.abs(e.value))) {
      problems.push(`different: ${key} is ${a.value} in the rules, ${e.value} in methods/`);
    }
  }
  for (const key of actual.keys()) if (!expected.has(key)) problems.push(`unknown: ${key} (not in methods/)`);
  return problems;
}

const ONE_MTOK = { input: 1_000_000, output: 0, cache_write: 0, cache_read: 0 };

/** Token counts for the formula test: every family, every way a name maps to one, and an almost empty model. */
export const PARITY_COUNTS: CountsByModel = {
  "claude-opus-5-5": { input: 1_200_000, output: 300_000, cache_write: 2_000_000, cache_read: 40_000_000 },
  "claude-haiku-5-5": { input: 500_000, output: 100_000, cache_write: 0, cache_read: 1_000_000 },
  "claude-sonnet-5-5": { input: 1, output: 0, cache_write: 0, cache_read: 0 },
  "mystery-model": { input: 700_000, output: 70_000, cache_write: 7_000, cache_read: 7_000_000 },
  "gemini-3-pro": ONE_MTOK,
  "gemini-3-flash": ONE_MTOK,
  "gpt-5-mini": ONE_MTOK,
  "gpt-5.5-pro": ONE_MTOK,
  "gpt-5-pro-mini": ONE_MTOK,
  "gpt-6-luna": ONE_MTOK,
  "mai-code-2-flash": ONE_MTOK,
  "GPT-5.5-PRO": ONE_MTOK,
  "claude-opus-5-5-mini": ONE_MTOK, // a Claude name wins over the size words
};

/** A promtool test whose expected values come from runMethods(). */
export function buildTest(counts: CountsByModel = PARITY_COUNTS): object {
  const input_series = Object.entries(counts).flatMap(([model, t]) =>
    TOKEN_TYPES.map((type) => ({
      series: `claude_tokens_${type}{user="u",team="t",tool="claude-code",source="main",model="${model}",collector_run="1"}`,
      values: `${t[type]}x20`,
    })),
  );
  const byCache: Record<string, Estimates> = {
    discount: runMethods(counts, { cache: "discount" }),
    full: runMethods(counts, { cache: "full" }),
  };
  const promql_expr_test: object[] = [];
  for (const method of Object.keys(byCache.discount)) {
    const caches = method.startsWith("watershed-") ? ["discount", "full"] : ["default"];
    for (const cache of caches) {
      const r = byCache[cache === "default" ? "discount" : cache][method];
      for (const q of QUANTITIES) {
        const v = r[q];
        promql_expr_test.push({
          expr: `sum(sum_over_time(ai_estimate_increment{method="${method}",cache="${cache}",quantity="${q}"}[1h]))`,
          eval_time: "7m",
          // A quantity the method does not cover must have no series at all.
          exp_samples: v === undefined ? [] : [{ labels: "{}", value: v }],
        });
      }
    }
  }
  // Model by model, so that two wrong families cannot cancel out in the totals.
  for (const [model, t] of Object.entries(counts)) {
    promql_expr_test.push({
      expr: `sum(sum_over_time(ai_estimate_increment{method="claudecarbon",quantity="kwh",model="${model}"}[1h]))`,
      eval_time: "7m",
      exp_samples: [{ labels: "{}", value: claudecarbon.estimates({ [model]: t }).claudecarbon.kwh }],
    });
  }
  return {
    rule_files: ["../../rules/*.rules.yml"],
    evaluation_interval: "1m",
    group_eval_order: ["ai-factors", "claude-energy"],
    fuzzy_compare: true,
    tests: [{ name: "estimates match methods/", interval: "15s", input_series, promql_expr_test }],
  };
}

if (import.meta.main) {
  const problems = compareFactors(loadFactors(FACTORS));
  for (const p of problems) console.error(p);
  console.log(problems.length ? `factors: ${problems.length} difference(s)` : "factors: same as methods/");

  mkdirSync(join(GENERATED, ".."), { recursive: true });
  writeFileSync(GENERATED, JSON.stringify(buildTest(), null, 2)); // JSON is valid YAML
  const status = promtool("test", "rules", "pipeline/tests/.generated/parity.test.yml");
  console.log(status === 0 ? "formulas: same as methods/" : "formulas: differ from methods/ (see above)");
  process.exit(problems.length || status ? 1 : 0);
}
