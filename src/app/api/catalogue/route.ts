import { connection } from "next/server";
import { CATALOGUE, fullRate, maxFullRate, ratesFor } from "@/lib/catalogue";
import type { CatalogueResponse } from "@/lib/api-types";
import { getCoinImagesOrNone, getCoinPrices } from "@/lib/server/coingecko";
import { json, upstreamError } from "@/lib/server/api";

// GET /api/catalogue: every item, its cashback rates, plus the live USD and EUR price and the icon of each item's stock.
export async function GET() {
  // Run per request, never at build time: prices are live and the key is read at runtime.
  await connection();
  try {
    const [coins, images] = await Promise.all([getCoinPrices(), getCoinImagesOrNone()]);
    const body: CatalogueResponse = {
      maxCashbackRate: maxFullRate(),
      items: CATALOGUE.map((item) => ({
        ...item,
        ...ratesFor(item.id),
        cashbackRate: fullRate(item.id),
        stockPrice: coins.prices[item.stock.coingeckoId] ?? null,
        stockIcon: images[item.stock.coingeckoId] ?? null,
      })),
      pricedAt: new Date(coins.fetchedAt).toISOString(),
      priceSource: "CoinGecko",
      tokenIcons: images,
    };
    return json(body);
  } catch (e) {
    return upstreamError(e, "catalogue prices");
  }
}
