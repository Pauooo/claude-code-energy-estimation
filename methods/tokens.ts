/** Token-type names and helpers shared by the method modules. */

export const M = 1e6; // tokens per MTok

export const TOKEN_TYPES = ["input", "output", "cache_write", "cache_read"] as const;
export type TokenType = (typeof TOKEN_TYPES)[number];

/** Number of tokens of each token type. */
export type TokenCounts = Record<TokenType, number>;

/** Token counts per model name. */
export type CountsByModel = Record<string, TokenCounts>;

export function empty(): TokenCounts {
  return { input: 0, output: 0, cache_write: 0, cache_read: 0 };
}

/** Add up the token counts of every model. */
export function sumModels(countsByModel: CountsByModel): TokenCounts {
  const total = empty();
  for (const t of Object.values(countsByModel)) {
    for (const k of TOKEN_TYPES) total[k] += t[k];
  }
  return total;
}
