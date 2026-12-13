import { connection, type NextRequest } from "next/server";
import { CATALOGUE, findItem, isItemPackage, ratesFor } from "@/lib/catalogue";
import { boostCovered } from "@/lib/rate-display";
import type { PoolResponse } from "@/lib/api-types";
import { TEST_PRICE_USD } from "@/lib/payment";
import { boostLedger } from "@/lib/server/boost";
import { eurPerUsd, getCoinPrices } from "@/lib/server/coingecko";
import { isTestMode } from "@/lib/server/env";
import { json, jsonError, parseSolanaAddress } from "@/lib/server/api";
import { limitRequest } from "@/lib/server/rate-limit";

// GET /api/pool: the launch boost pool (budget, reserved, paid, left, percent left).
// GET /api/pool?item=<id>&package=<face value>[&wallet=<address>]: also a preview of the rate that
// order would get now (nothing is held; the quote locks the rate when the payment is prepared).
export async function GET(request: NextRequest) {
  // Per request, never at build time: the pool is live.
  await connection();
  const limited = await limitRequest(request, "pool");
  if (limited) return limited;
  const params = request.nextUrl.searchParams;
  const ledger = boostLedger();
  try {
    const status = await ledger.status();
    const testMode = isTestMode();
    // EUR cards need the rate only outside TEST MODE (cached prices, no extra call per item).
    const fx = !testMode && CATALOGUE.some((i) => i.bitrefill.currency === "EUR") ? eurPerUsd(await getCoinPrices()) : 1;
    const covered: Record<string, boolean> = {};
    for (const item of CATALOGUE) {
      const smallest = Math.min(...item.bitrefill.packages);
      const charge = testMode ? TEST_PRICE_USD : item.bitrefill.currency === "USD" ? smallest : smallest / fx;
      covered[item.id] = boostCovered(status.leftUsd, charge, ratesFor(item.id).boostRate);
    }
    const body: PoolResponse = { ...status, boostCovered: covered };
    const itemId = params.get("item");
    if (itemId) {
      const item = findItem(itemId);
      if (!item) return jsonError(404, "unknown_item", `No catalogue item '${itemId.slice(0, 64)}'.`);
      const packageValue = Number(params.get("package"));
      if (!isItemPackage(item, packageValue)) return jsonError(400, "invalid_package", `'package' must be one of ${item.bitrefill.packages.join(", ")}.`);
      const rawWallet = params.get("wallet");
      const wallet = rawWallet ? parseSolanaAddress(rawWallet.trim()) : null;
      if (rawWallet && !wallet) return jsonError(400, "invalid_wallet", "'wallet' must be a base58 Solana address.");
      // The amount charged, as the payment will compute it: the test price, or the card in USD.
      const usdDue = isTestMode()
        ? TEST_PRICE_USD
        : item.bitrefill.currency === "USD"
          ? packageValue
          : packageValue / eurPerUsd(await getCoinPrices());
      const { baseRate, boostRate } = ratesFor(item.id);
      const decision = await ledger.preview(wallet?.toBase58() ?? null, Math.round(usdDue * boostRate * 1e9) / 1e9);
      body.preview = {
        baseRate,
        boostRate,
        boosted: decision.boosted,
        rate: Math.round((baseRate + (decision.boosted ? boostRate : 0)) * 10000) / 10000,
        ...(!decision.boosted && decision.reason !== "none" ? { noBoost: decision.reason } : {}),
      };
    }
    return json(body);
  } catch (e) {
    console.error(`[pool] ${e instanceof Error ? e.message : e}`);
    return jsonError(503, "pool_unavailable", "The launch boost pool could not be read. Try again shortly.");
  }
}
