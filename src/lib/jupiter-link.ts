// Links to Jupiter's own swap page. Portable.

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

/**
 * Jupiter's swap page with a token to sell and USDC to buy. Format checked on jup.ag:
 * /swap?sell=<mint>&buy=<mint> pre-fills both sides (the older /swap/<in>-<out> path no longer does).
 */
export function jupiterSellUrl(mint: string, buyMint: string = USDC_MINT): string {
  return `https://jup.ag/swap?${new URLSearchParams({ sell: mint, buy: buyMint })}`;
}
