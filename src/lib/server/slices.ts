// My Slices: a wallet's stock-token holdings, valued, plus its order history.
import "server-only";
import { PublicKey } from "@solana/web3.js";
import { CATALOGUE } from "@/lib/catalogue";
import { orderRate } from "@/lib/orders/rate";
import type { SliceOrderSummary, SlicesResponse } from "@/lib/api-types";
import { holdingValue, type Holding } from "@/lib/slices";
import { getCoinPrices } from "@/lib/server/coingecko";
import { orderStore } from "@/lib/server/orders";
import { rpc } from "@/lib/server/solana-balances";

/** UI balance of one mint (the RPC's parsed amount already applies the scaled-UI multiplier). */
async function uiBalance(owner: PublicKey, mint: string): Promise<number> {
  const { value } = await rpc().getParsedTokenAccountsByOwner(owner, { mint: new PublicKey(mint) }, "confirmed");
  return value.reduce((sum, a) => sum + Number(a.account.data.parsed?.info?.tokenAmount?.uiAmountString ?? 0), 0);
}

export async function getSlices(owner: PublicKey): Promise<SlicesResponse> {
  const [coins, balances, orders] = await Promise.all([
    getCoinPrices(),
    Promise.all(CATALOGUE.map((item) => uiBalance(owner, item.stock.solanaMint))),
    orderStore().ordersForPayer(owner.toBase58(), 50),
  ]);

  const holdings: Holding[] = [];
  CATALOGUE.forEach((item, i) => {
    const amount = balances[i];
    const price = coins.prices[item.stock.coingeckoId];
    if (!(amount > 0) || !price) return;
    holdings.push({
      itemId: item.id,
      symbol: item.stock.symbol,
      company: item.stock.company,
      amount,
      price: { usd: price.usd, eur: price.eur },
      value: holdingValue(amount, price),
      change24hPct: price.change24hPct,
    });
  });

  const summaries: SliceOrderSummary[] = orders.map((o) => ({
    id: o.id,
    createdAt: o.createdAt,
    status: o.status,
    testMode: o.testMode,
    itemName: o.item.name,
    package: o.package,
    cashback: {
      amountUi: o.cashback.amountUi ?? null,
      usdValue: o.cashback.usdValue ?? null,
      symbol: CATALOGUE.find((i) => i.id === o.item.id)?.stock.symbol ?? "",
      rate: orderRate(o),
    },
  }));

  return { address: owner.toBase58(), holdings, orders: summaries, pricedAt: new Date(coins.fetchedAt).toISOString(), priceSource: "CoinGecko" };
}
