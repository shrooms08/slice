// The rate a shop tile, floating tag or ticket shows. Pure, unit tested.
import { fullRate, ratesFor } from "./catalogue.ts";

export type DisplayRate = { rate: number; paused: boolean };

/**
 * Full rate (base plus boost) while the boost pool can cover this brand's boost; its base rate,
 * marked "boost paused", once it cannot. Unknown (pool not loaded yet): the full rate, as before.
 */
export function displayRate(itemId: string, boostCovered: boolean | undefined): DisplayRate {
  if (boostCovered === false) return { rate: ratesFor(itemId).baseRate, paused: true };
  return { rate: fullRate(itemId), paused: false };
}

/**
 * Whether the pool's remaining dollars cover a brand's boost on its smallest order (the test
 * charge in TEST MODE, else the smallest card in US dollars). Never a partial boost.
 */
export function boostCovered(leftUsd: number, smallestChargeUsd: number, boostRate: number): boolean {
  const boostUsd = Math.round(smallestChargeUsd * boostRate * 1e9) / 1e9;
  return boostUsd <= Math.round(leftUsd * 1e9) / 1e9;
}
