/**
 * Watershed, "Estimating GHG Emissions from AI Use: Framework for
 * Corporate-Level Measurement", Activity Tier (defaults as of June 2026)
 * https://cdn.sanity.io/files/3ogo9b9g/production/a5c1f64ca5864e61b47e6384ee4d0ed31bc861f4.pdf
 *
 *     Electricity (kWh)  = (I x EI_in + O x EI_out) x PUE
 *     Operational kgCO2e = Electricity x GI / 1000
 *     Embodied kgCO2e    = E_emb   x (I + O)        [per MTok]
 *     Training kgCO2e    = E_train x (I + O)        [reported separately]
 *
 * The paper gives no factor for cached tokens; footnote 54 says the prefill
 * term should be discounted for cache hits. Options used here:
 *   opts.cache        "discount" (0.1x read, borrowed from Couch and
 *                     ClaudeCarbon; 1.0x write, because writing to the cache is
 *                     an ordinary prefill and the 1.25x elsewhere is a price
 *                     ratio: docs/research/STATE_OF_THE_ART.md, 4.2)
 *                     or "full" (naive: cached tokens count as normal input;
 *                     footnote 54 says this overstates agentic workloads)
 *   opts.cacheRead    replaces the 0.1x read weight of "discount"
 *   opts.grid         location-based gCO2e/kWh (default: the variant's grid)
 *   opts.gridMarket   market-based gCO2e/kWh (default: same as location, as the paper says)
 * The cache weights apply to electricity only. Embodied and training use every
 * token, unweighted (I = input + cache_write + cache_read), because the paper
 * defines them per token on (I + O) and its denominators (2.4 B tokens per
 * accelerator-year, 10^14 lifetime tokens) count all tokens served. The paper
 * gives no cache rule for these two lines, so this is the literal reading.
 */
import type { CacheTreatment, Estimate, Estimates, MethodOptions } from "./types.ts";
import { M, sumModels, type CountsByModel, type TokenCounts } from "./tokens.ts";

export type Variant = {
  ei_in: number; // Wh per million tokens, before PUE
  ei_out: number;
  pue: number;
  grid: number; // gCO2e/kWh
  e_emb: number; // kgCO2e/MTok
  e_train: number; // kgCO2e/MTok
};

// Table 2 of the paper.
export const VARIANTS: Record<string, Variant> = {
  "watershed-hyperscaler": {
    ei_in: 320, ei_out: 960, pue: 1.1,
    grid: 341, // paper: regional factor for serving region; US average as fallback
    e_emb: 0.017, e_train: 0.1,
  },
  "watershed-unknown": {
    ei_in: 700, ei_out: 2100, pue: 1.56,
    grid: 341, e_emb: 0.025, e_train: 0.5,
  },
  // Simplified tier: one blended factor, US-average PUE (LBNL). The paper's
  // simplified example includes embodied and training (Table 3, "Estimated" /
  // "Approximated"; its 9.1 t total needs them). Hyperscaler values used here.
  "watershed-simplified": {
    ei_in: 800, ei_out: 800, pue: 1.45,
    grid: 341, e_emb: 0.017, e_train: 0.1,
  },
};

export const CACHE_WEIGHTS: Record<CacheTreatment, { cache_write: number; cache_read: number }> = {
  discount: { cache_write: 1.0, cache_read: 0.1 },
  full: { cache_write: 1.0, cache_read: 1.0 },
};

export function estimate(
  tok: TokenCounts,
  f: Variant,
  cache: CacheTreatment = "discount",
  grid?: number,
  gridMarket?: number,
  cacheRead?: number,
): Estimate {
  const w = { ...CACHE_WEIGHTS[cache] };
  if (cache === "discount" && cacheRead !== undefined) w.cache_read = cacheRead;
  const giLoc = grid ?? f.grid;
  const giMkt = gridMarket ?? giLoc;
  // Cached prompt tokens are prefill work, so they use the input factor.
  const i = tok.input + w.cache_write * tok.cache_write + w.cache_read * tok.cache_read;
  const o = tok.output;
  const kwh = ((((i * f.ei_in + o * f.ei_out) / M) * f.pue) / 1000);
  // Embodied and training: all tokens, not cache-weighted (see header).
  const mtok = (tok.input + tok.cache_write + tok.cache_read + o) / M;
  return {
    kwh,
    op_loc: (kwh * giLoc) / 1000,
    op_mkt: (kwh * giMkt) / 1000,
    embodied: mtok * f.e_emb,
    training: mtok * f.e_train,
  };
}

export function estimates(countsByModel: CountsByModel, opts: MethodOptions): Estimates {
  const tok = sumModels(countsByModel);
  const out: Estimates = {};
  for (const [name, f] of Object.entries(VARIANTS)) {
    out[name] = estimate(tok, f, opts.cache, opts.grid, opts.gridMarket, opts.cacheRead);
  }
  return out;
}
