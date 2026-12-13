// Pure price math. No I/O: shared by /api/quote and the Checkout screen so both give the same numbers.
import type { Currency } from "@/lib/catalogue";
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

/** Cashback value in the card's currency at a rate (a fraction), rounded to cents. */
export function cashbackValue(cardValue: number, rate: number): number {
  return Math.round(cardValue * rate * 100) / 100;
}
