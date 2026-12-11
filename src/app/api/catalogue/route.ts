import { connection } from "next/server";
import { CASHBACK_RATE, CATALOGUE } from "@/lib/catalogue";
import type { CatalogueResponse } from "@/lib/api-types";
import { getCoinPrices } from "@/lib/server/coingecko";
import { json, upstreamError } from "@/lib/server/api";

// GET /api/catalogue: the five items plus the live USD and EUR price of each item's stock.
export async function GET() {
  // Run per request, never at build time: prices are live and the key is read at runtime.
  await connection();
  try {
    const coins = await getCoinPrices();
    const body: CatalogueResponse = {
      cashbackRate: CASHBACK_RATE,
      items: CATALOGUE.map((item) => ({ ...item, stockPrice: coins.prices[item.stock.coingeckoId] ?? null })),
      pricedAt: new Date(coins.fetchedAt).toISOString(),
      priceSource: "CoinGecko",
    };
    return json(body);
  } catch (e) {
    return upstreamError(e, "catalogue prices");
  }
}
