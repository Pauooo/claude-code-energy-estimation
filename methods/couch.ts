/**
 * Simon Couch, "Electricity use of AI coding agents" (2026-01-20)
 * https://simonpcouch.com/blog/2026-01-20-cc-impact/
 *
 * Electricity only: no PUE, no grid factor, so no CO2e.
 * Factors in Wh per million tokens, from Epoch AI's 100k-context GPT-4o case,
 * with output = 5 x input, cache write = 1.25 x input, cache read = 0.1 x input
 * (Anthropic price ratios). Same factors for every model.
 */
import type { Estimates, MethodOptions } from "./types.ts";
import { M, TOKEN_TYPES, sumModels, type CountsByModel, type TokenCounts } from "./tokens.ts";

export const WH_PER_MTOK: TokenCounts = { input: 390, output: 1950, cache_write: 490, cache_read: 39 };

export function estimates(countsByModel: CountsByModel, opts?: MethodOptions): Estimates {
  const tok = sumModels(countsByModel);
  const factors = { ...WH_PER_MTOK };
  if (opts?.cacheRead !== undefined) factors.cache_read = opts.cacheRead * WH_PER_MTOK.input;
  let wh = 0;
  for (const t of TOKEN_TYPES) wh += tok[t] * factors[t];
  return { couch: { kwh: wh / M / 1000 } };
}
