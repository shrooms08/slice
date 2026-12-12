// Which wallet tokens Checkout lists, and what it says when none can pay. Pure, unit tested.
import type { Currency } from "./catalogue.ts";
import { formatMoney, shortenAddress } from "./format.ts";

/** Outside TEST_MODE, tokens worth less than this are not listed. */
export const LIVE_MIN_TOKEN_VALUE_USD = 0.5;
/**
 * The most a swap input can exceed the amount due: MAX_OVERPAY in src/lib/server/pay.ts
 * (slippage plus the sizing margin never take it past 2%). A unit test keeps the two equal.
 */
export const SWAP_MARGIN_MAX = 0.02;

/**
 * The smallest token value Checkout lists. TEST_MODE (testPriceUsd set): the test charge plus the
 * swap margin, so any token that can cover the charge is listed. Otherwise $0.50.
 */
export function minTokenValueUsd(testPriceUsd: number | null): number {
  return testPriceUsd == null ? LIVE_MIN_TOKEN_VALUE_USD : testPriceUsd * (1 + SWAP_MARGIN_MAX);
}

/** Priced tokens worth at least the floor. */
export function listableTokens<T extends { value: { usd: number } }>(priced: T[], minUsd: number): T[] {
  return priced.filter((t) => t.value.usd >= minUsd);
}

const sol = (lamports: number, decimals: number, round: (n: number) => number) =>
  (round((lamports / 1e9) * 10 ** decimals) / 10 ** decimals).toLocaleString("en-US", { maximumFractionDigits: decimals });

/**
 * What a wallet with no token that can pay is missing, in one sentence, with the figures from
 * the existing SOL requirement estimate. e.g. "This wallet (Etkp...oR7B) needs about $0.02 of
 * any token, plus about 0.0021 SOL for network fees. It holds 0.0004 SOL."
 */
export function emptyStateMessage(opts: {
  address: string;
  charge: { value: number; currency: Currency };
  solLamports: number;
  /** SOL (lamports) a token payment needs besides the amount paid: solRequirement.token.total. */
  requirementLamports: number;
}): string {
  const amount = formatMoney(opts.charge.value, opts.charge.currency, { cents: !Number.isInteger(opts.charge.value) });
  const needed = sol(opts.requirementLamports, 4, Math.ceil);
  const held = opts.solLamports > 0 && opts.solLamports < 100_000 ? sol(opts.solLamports, 6, Math.floor) : sol(opts.solLamports, 4, Math.floor);
  return `This wallet (${shortenAddress(opts.address)}) needs about ${amount} of any token, plus about ${needed} SOL for network fees. It holds ${held} SOL.`;
}
