/**
 * What a method returns for some token counts. A missing key means the
 * method does not cover that figure.
 *   kwh        electricity at the data centre (incl. PUE if the method has one)
 *   op_loc     operational kgCO2e, location-based
 *   op_mkt     operational kgCO2e, market-based
 *   embodied   kgCO2e from hardware manufacturing
 *   training   kgCO2e from amortised model training
 *   total_loc  op_loc + embodied + training, added by runMethods when op_loc exists
 */
export type Estimate = {
  kwh?: number;
  op_loc?: number;
  op_mkt?: number;
  embodied?: number;
  training?: number;
  total_loc?: number;
};

export type Quantity = keyof Estimate;

export const QUANTITIES: Quantity[] = ["kwh", "op_loc", "op_mkt", "embodied", "training", "total_loc"];

/** Estimates per method name, e.g. { couch: {...}, "watershed-hyperscaler": {...} }. */
export type Estimates = Record<string, Estimate>;

export type CacheTreatment = "discount" | "full";

/** Options a method may use; each method reads only what it needs. */
export type MethodOptions = {
  cache: CacheTreatment; // Watershed: how cached tokens count
  cacheRead?: number; // replaces each method's cache-read weight, relative to input (Watershed: only with cache "discount")
  grid?: number; // Watershed: location-based gCO2e/kWh
  gridMarket?: number; // Watershed: market-based gCO2e/kWh
};
