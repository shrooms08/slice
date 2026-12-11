// Pure price math. No I/O: shared by /api/quote and the Checkout screen so both give the same numbers.
import { CASHBACK_RATE, type Currency } from "@/lib/catalogue";
import type { FiatPrice } from "@/lib/api-types";

export function priceIn(price: FiatPrice, currency: Currency): number {
  return currency === "USD" ? price.usd : price.eur;
}

/**
 * How much of a token a card costs. Rounded up to the token's decimals (capped at 9),
 * so paying the quoted amount never falls short.
 */
export function tokenAmountFor(cardValue: number, tokenPrice: number, decimals: number | null): number {
  if (!(tokenPrice > 0) || !(cardValue > 0)) return NaN;
  const raw = cardValue / tokenPrice;
  if (decimals == null) return raw;
  const factor = 10 ** Math.min(Math.max(decimals, 0), 9);
  // Subtract a hair before ceil so float noise (e.g. 2.0000000001) doesn't add a unit.
  return Math.ceil(raw * factor - 1e-9) / factor;
}

/** SOL kept back for network fees and account rent when deciding if native SOL can pay. */
export const SOL_FEE_RESERVE = 0.01;

/** Whether a balance covers a quoted amount. Native SOL must also leave the fee reserve. */
export function canAfford(balance: number, amount: number, native: boolean): boolean {
  if (!Number.isFinite(amount)) return false;
  return balance - (native ? SOL_FEE_RESERVE : 0) >= amount;
}

/** Cashback value in the card's currency, rounded to cents. */
export function cashbackValue(cardValue: number): number {
  return Math.round(cardValue * CASHBACK_RATE * 100) / 100;
}
