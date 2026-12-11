import type { WalletToken, WalletTokensResponse } from "@/lib/api-types";
import type { Currency } from "@/lib/catalogue";
import { affordability } from "@/lib/fee-requirement";
import { USDC_MINT } from "@/lib/payment";
import { priceIn, tokenAmountFor } from "@/lib/pricing";
import { uiToRaw } from "@/lib/units";

/** What the payer is charged: the card's own price, or the test price in TEST_MODE. */
export type Charge = { value: number; currency: Currency };

export type PayRow = WalletToken & {
  key: string;
  cost: number;
  affordable: boolean;
  /** Why the row cannot pay: too little of the token, or too little SOL for network fees. */
  shortfall: "balance" | "sol_fees" | null;
};

export function buildRows(
  wallet: Pick<WalletTokensResponse, "tokens" | "solLamports" | "solRequirement">,
  charge: Charge,
): { rows: PayRow[]; suggested: string | null } {
  const solLamports = BigInt(wallet.solLamports);
  const rows = wallet.tokens.map((t): PayRow => {
    // The server takes USDC 1:1 for the USD due, so price it at exactly $1 here too.
    const price = t.mint === USDC_MINT ? { usd: 1, eur: t.price.eur / t.price.usd } : t.price;
    const cost = tokenAmountFor(charge.value, priceIn(price, charge.currency), t.decimals);
    const requirement = t.native ? wallet.solRequirement.sol : t.mint === USDC_MINT ? wallet.solRequirement.usdc : wallet.solRequirement.token;
    let result: ReturnType<typeof affordability> = { ok: false, reason: "balance" };
    if (Number.isFinite(cost)) {
      result = affordability({
        payWithSol: t.native,
        balanceRaw: t.native ? solLamports : uiToRaw(t.balance, t.uiMultiplier, t.decimals),
        amountRaw: uiToRaw(cost, t.uiMultiplier, t.decimals),
        solLamports,
        requirementLamports: requirement.total,
      });
    }
    return {
      ...t,
      key: `${t.native ? "native" : "spl"}:${t.mint}`,
      cost,
      affordable: result.ok,
      shortfall: result.ok ? null : result.reason,
    };
  });
  // Suggested: the affordable token with the highest 24 hour gain.
  let suggested: PayRow | null = null;
  for (const r of rows) {
    if (!r.affordable || r.change24hPct == null) continue;
    if (!suggested || r.change24hPct > (suggested.change24hPct ?? -Infinity)) suggested = r;
  }
  return { rows, suggested: suggested?.key ?? null };
}
