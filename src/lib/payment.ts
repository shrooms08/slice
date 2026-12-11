// Payment constants shared by server and client. No secrets.

/** In TEST_MODE every card is charged this much, in USD, of the chosen token. */
export const TEST_PRICE_USD = 0.02;

/** A prepared payment must be signed and sent within this time. */
export const QUOTE_TTL_MS = 60_000;

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const USDC_DECIMALS = 6;

export function solscanTxUrl(signature: string): string {
  return `https://solscan.io/tx/${signature}`;
}
