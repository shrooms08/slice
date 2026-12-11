// Token unit conversion. Pure, no imports: shared by server and client, and unit tested.
//
// UI units are what wallets display. Raw units are what transactions and Jupiter use.
// Token-2022 mints with a scaled UI amount (tokenized stocks) display raw amounts times a
// multiplier: NFLXx shows 10x its raw amount after Netflix's 10-for-1 split.
//
//   raw = UI amount / multiplier * 10^decimals
//   UI  = raw / 10^decimals * multiplier

function checkArgs(multiplier: number, decimals: number) {
  if (!(multiplier > 0) || !Number.isFinite(multiplier)) throw new RangeError(`Invalid UI multiplier: ${multiplier}`);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) throw new RangeError(`Invalid decimals: ${decimals}`);
}

/**
 * Converts a UI amount to raw base units, rounding up so a payment is never short by a unit.
 * Float math: exact for amounts below 2^53 raw units, and within 1e-15 relative above.
 */
export function uiToRaw(ui: number, multiplier: number, decimals: number): bigint {
  checkArgs(multiplier, decimals);
  if (!(ui >= 0) || !Number.isFinite(ui)) throw new RangeError(`Invalid UI amount: ${ui}`);
  const raw = (ui / multiplier) * 10 ** decimals;
  // Strip float noise (e.g. 8999999.999999998) before rounding up.
  const nearest = Math.round(raw);
  return BigInt(Math.abs(raw - nearest) < 1e-6 ? nearest : Math.ceil(raw));
}

/** Converts raw base units to the UI amount wallets display. */
export function rawToUi(raw: bigint, multiplier: number, decimals: number): number {
  checkArgs(multiplier, decimals);
  // Multiply before dividing: 9_000_000 * 10 / 1e8 is exactly 0.9, the other order is not.
  return (Number(raw) * multiplier) / 10 ** decimals;
}

/** USD amount to USDC base units (6 decimals), rounded up to the next micro-USDC. */
export function usdToUsdcRaw(usd: number): bigint {
  if (!(usd >= 0) || !Number.isFinite(usd)) throw new RangeError(`Invalid USD amount: ${usd}`);
  const micro = usd * 1e6;
  const nearest = Math.round(micro);
  return BigInt(Math.abs(micro - nearest) < 1e-6 ? nearest : Math.ceil(micro));
}
