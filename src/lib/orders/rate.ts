// The cashback rate an order earns, locked when the quote is made. Portable, unit tested.
import { LEGACY_CASHBACK_RATE } from "../catalogue.ts";
import type { NoBoostReason } from "./boost.ts";
import type { Order } from "./types.ts";

/** What a signed quote carries: the rates it promises (boost 0 when no boost applies). */
export type QuoteCashback = { base: number; boost: number; boostUsd: number; noBoost?: NoBoostReason };

/**
 * What an order stores: the quote's rates, their total, the quote id the boost is held under and
 * when the quote was made (its calendar month counts against the wallet's monthly cap).
 */
export type AppliedRate = QuoteCashback & { total: number; quoteId: string; quotedAt?: number };

/** A quote's cashback field is well formed (rates between 0 and 1, a known reason). */
export function validQuoteCashback(cb: unknown): cb is QuoteCashback {
  if (!cb || typeof cb !== "object") return false;
  const c = cb as Record<string, unknown>;
  const rate = (v: unknown) => typeof v === "number" && v >= 0 && v < 1;
  return rate(c.base) && rate(c.boost) && typeof c.boostUsd === "number" && c.boostUsd >= 0 && (c.noBoost === undefined || c.noBoost === "pool" || c.noBoost === "cap");
}

const round4 = (n: number) => Math.round(n * 10000) / 10000;

/**
 * The rate for an order from its signed quote. A quote made before per-brand rates has none and
 * keeps the flat 5% it was shown with.
 */
export function rateFromQuote(cb: QuoteCashback | undefined, quoteId: string, quotedAt?: number): AppliedRate {
  if (!cb) return { base: LEGACY_CASHBACK_RATE, boost: 0, boostUsd: 0, total: LEGACY_CASHBACK_RATE, quoteId, quotedAt };
  return { ...cb, total: round4(cb.base + cb.boost), quoteId, quotedAt };
}

/** The total rate an order earns: its stored rate, or 5% for orders made before per-brand rates. */
export function orderRate(order: Pick<Order, "cashback">): number {
  return order.cashback.rate?.total ?? LEGACY_CASHBACK_RATE;
}

/** Whether an order holds a launch boost (so the boost pool must be settled for it). */
export function hasBoost(order: Pick<Order, "cashback">): boolean {
  return (order.cashback.rate?.boost ?? 0) > 0 && (order.cashback.rate?.boostUsd ?? 0) > 0;
}
