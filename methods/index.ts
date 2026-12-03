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

export * from "./tokens.ts";
export * from "./types.ts";
