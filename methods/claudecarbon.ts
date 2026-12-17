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
export const DEFAULT_FAMILY: Family = "sonnet"; // for names that match nothing below; this project's choice, not ClaudeCarbon's
export const PUE = 1.2;
export const GRID = 384; // gCO2e/kWh, US average (EPA 2024)
// How much a token of each type counts (Anthropic price ratios for the cache).
export const TOKEN_WEIGHT: TokenCounts = { input: 1, output: 1, cache_write: 1.25, cache_read: 0.1 };

const FAMILIES = Object.keys(J_PER_TOKEN) as Family[];

// Non-Claude models, matched by size from whole words in the name ("gemini" is
// not "mini"). This project's assumption, not part of ClaudeCarbon's methodology.
// First match wins; a name that matches none counts as DEFAULT_FAMILY.
export const SIZE_PATTERNS: [RegExp, Family][] = [
  [/(^|[^a-z])(mini|nano|flash)([^a-z]|$)/, "haiku"],
  [/(^|[^a-z])gpt[^a-z](.*[^a-z])?pro([^a-z]|$)/, "opus"],
];

const claudeFamily = (name: string) => FAMILIES.find((f) => name.includes(f));

export function family(model: string): Family {
  const name = model.toLowerCase();
  return claudeFamily(name) ?? SIZE_PATTERNS.find(([pattern]) => pattern.test(name))?.[1] ?? DEFAULT_FAMILY;
}

/** Models ClaudeCarbon does not cover, with the family each one counts as. */
export function assumedFamilies(models: Iterable<string>): { model: string; family: Family }[] {
  return [...new Set(models)]
    .filter((m) => !claudeFamily(m.toLowerCase()))
    .sort()
    .map((model) => ({ model, family: family(model) }));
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
