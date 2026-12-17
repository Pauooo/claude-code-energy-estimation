/**
 * ClaudeCarbon, METHODOLOGY.md v1.2 (2025-12-18)
 * https://github.com/metztim/claude-carbon/blob/main/METHODOLOGY.md
 *
 * Electricity and operational CO2e (location-based, US average).
 * One J/token factor per model family, the same for input and output.
 * Cache read counts 0.1x, cache write 1.25x (Anthropic price ratios).
 * No embodied hardware, no training.
 */
import type { Estimates, MethodOptions } from "./types.ts";
import { TOKEN_TYPES, type CountsByModel, type TokenCounts } from "./tokens.ts";

export const J_PER_TOKEN = { haiku: 0.3, sonnet: 1.0, opus: 2.0 };
export type Family = keyof typeof J_PER_TOKEN;
export const DEFAULT_FAMILY: Family = "sonnet"; // this project's choice for model names that match none of the above (not in ClaudeCarbon's methodology)
export const PUE = 1.2;
export const GRID = 384; // gCO2e/kWh, US average (EPA 2024)
// How much a token of each type counts (Anthropic price ratios for the cache).
export const TOKEN_WEIGHT: TokenCounts = { input: 1, output: 1, cache_write: 1.25, cache_read: 0.1 };

const FAMILIES = Object.keys(J_PER_TOKEN) as Family[];

export function family(model: string): Family {
  const name = model.toLowerCase();
  return FAMILIES.find((f) => name.includes(f)) ?? DEFAULT_FAMILY;
}

/** Models that fall back to DEFAULT_FAMILY factors. */
export function unknownModels(models: Iterable<string>): string[] {
  return [...models].filter((m) => !FAMILIES.some((f) => m.toLowerCase().includes(f))).sort();
}

export function estimates(countsByModel: CountsByModel, opts?: MethodOptions): Estimates {
  const weights = { ...TOKEN_WEIGHT, cache_read: opts?.cacheRead ?? TOKEN_WEIGHT.cache_read };
  let joules = 0;
  for (const [model, t] of Object.entries(countsByModel)) {
    let effective = 0;
    for (const k of TOKEN_TYPES) effective += t[k] * weights[k];
    joules += effective * J_PER_TOKEN[family(model)];
  }
  const kwh = (joules * PUE) / 3600 / 1000;
  return { claudecarbon: { kwh, op_loc: (kwh * GRID) / 1000 } };
}
