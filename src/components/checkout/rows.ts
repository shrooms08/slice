import type { WalletToken } from "@/lib/api-types";
import type { Currency } from "@/lib/catalogue";
import { USDC_MINT } from "@/lib/payment";
import { canAfford, priceIn, tokenAmountFor } from "@/lib/pricing";

/** What the payer is charged: the card's own price, or the test price in TEST_MODE. */
export type Charge = { value: number; currency: Currency };

export type PayRow = WalletToken & { key: string; cost: number; affordable: boolean };

export function buildRows(tokens: WalletToken[], charge: Charge): { rows: PayRow[]; suggested: string | null } {
  const rows = tokens.map((t) => {
    // The server takes USDC 1:1 for the USD due, so price it at exactly $1 here too.
    const price = t.mint === USDC_MINT ? { usd: 1, eur: t.price.eur / t.price.usd } : t.price;
    const cost = tokenAmountFor(charge.value, priceIn(price, charge.currency), t.decimals);
    return { ...t, key: `${t.native ? "native" : "spl"}:${t.mint}`, cost, affordable: canAfford(t.balance, cost, t.native) };
  });
  // Suggested: the affordable token with the highest 24 hour gain.
  let suggested: PayRow | null = null;
  for (const r of rows) {
    if (!r.affordable || r.change24hPct == null) continue;
    if (!suggested || r.change24hPct > (suggested.change24hPct ?? -Infinity)) suggested = r;
  }
  return { rows, suggested: suggested?.key ?? null };
}
