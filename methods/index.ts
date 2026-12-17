/**
 * One module per estimation method. Each module exports
 *
 *     estimates(countsByModel, opts): Estimates
 *
 * To add a method, create methods/<name>.ts with that function and add it to
 * MODULES below. These TypeScript methods are the reference: the Prometheus
 * rules in pipeline/rules/ are a copy, checked against them by a parity test.
 */
import * as claudecarbon from "./claudecarbon.ts";
import * as couch from "./couch.ts";
import * as watershed from "./watershed.ts";
import type { CountsByModel } from "./tokens.ts";
import type { Estimates, MethodOptions } from "./types.ts";

export type MethodModule = {
  estimates: (countsByModel: CountsByModel, opts: MethodOptions) => Estimates;
};

export const MODULES: MethodModule[] = [couch, claudecarbon, watershed];

export const DEFAULT_OPTIONS: MethodOptions = { cache: "discount" };

/** Call every method module and add total_loc where it makes sense. */
export function runMethods(countsByModel: CountsByModel, opts: MethodOptions = DEFAULT_OPTIONS): Estimates {
  const results: Estimates = {};
  for (const module of MODULES) Object.assign(results, module.estimates(countsByModel, opts));
  for (const r of Object.values(results)) {
    if (r.op_loc !== undefined) r.total_loc = r.op_loc + (r.embodied ?? 0) + (r.training ?? 0);
  }
  return results;
}

/** Lowest and highest value of one quantity across the methods that cover it. */
export function range(results: Estimates, quantity: keyof Estimates[string]): { min: number; max: number } | undefined {
  const values = Object.values(results)
    .map((r) => r[quantity])
    .filter((v): v is number => v !== undefined);
  if (values.length === 0) return undefined;
  return { min: Math.min(...values), max: Math.max(...values) };
}

/**
 * Cache-read weights, relative to fresh input, for the sensitivity sweep. No
 * provider has published a measured value; 0.1x is Anthropic's price ratio.
 * The 1-25% bracket is Hausfather's: docs/research/STATE_OF_THE_ART.md, 4.2 and 9.
 */
export const CACHE_READ_SWEEP = { low: 0.01, central: 0.1, high: 0.25 };
export type SweepPoint = keyof typeof CACHE_READ_SWEEP;
export const SWEEP_POINTS = Object.keys(CACHE_READ_SWEEP) as SweepPoint[];
export type Sweep = Record<SweepPoint, Estimates>;

/** Every method, recomputed at each cache-read weight of the sweep. */
export function sweepCacheRead(countsByModel: CountsByModel, opts: MethodOptions = DEFAULT_OPTIONS): Sweep {
  const at = (point: SweepPoint) => runMethods(countsByModel, { ...opts, cacheRead: CACHE_READ_SWEEP[point] });
  return { low: at("low"), central: at("central"), high: at("high") };
}

/** Lowest method at the lowest cache-read weight to highest method at the highest. */
export function sweepRange(sweep: Sweep, quantity: keyof Estimates[string]): { min: number; max: number } | undefined {
  const low = range(sweep.low, quantity);
  const high = range(sweep.high, quantity);
  return low && high && { min: low.min, max: high.max };
}

export * from "./tokens.ts";
export * from "./types.ts";
