// How an order's cashback rate reads on the order page and in My Slices. Pure, unit tested.
import { LEGACY_CASHBACK_RATE, ratePercent } from "./catalogue.ts";
import type { AppliedRate } from "./orders/rate.ts";

/** The total rate an order earned: its locked rate, or 5% for orders made before per-brand rates. */
export function appliedRatePercent(rate: AppliedRate | undefined): string {
  return ratePercent(rate?.total ?? LEGACY_CASHBACK_RATE);
}

/**
 * The breakdown: "1% Slice rate + 2% launch boost", "1% Slice rate (launch boost pool was used up)",
 * or null for orders made before per-brand rates (they show only their 5%).
 */
export function rateBreakdown(rate: AppliedRate | undefined): string | null {
  if (!rate || (rate.boost === 0 && rate.base === LEGACY_CASHBACK_RATE && !rate.noBoost)) return null;
  if (rate.boost > 0) return `${ratePercent(rate.base)} Slice rate + ${ratePercent(rate.boost)} launch boost`;
  if (rate.noBoost === "pool") return `${ratePercent(rate.base)} Slice rate (launch boost pool was used up)`;
  if (rate.noBoost === "cap") return `${ratePercent(rate.base)} Slice rate (monthly boost limit reached)`;
  return `${ratePercent(rate.base)} Slice rate`;
}
