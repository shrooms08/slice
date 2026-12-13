import type { NextRequest } from "next/server";
import type { QuoteResponse } from "@/lib/api-types";
import { findItem, fullRate, isItemPackage, ratesFor } from "@/lib/catalogue";
import { cashbackValue, priceIn, tokenAmountFor } from "@/lib/pricing";
import {
  eurPerUsd,
  getCoinPrices,
  getOnchainPrices,
  getTokenInfo,
  SOL_COIN_ID,
  WRAPPED_SOL_MINT,
} from "@/lib/server/coingecko";
import { getMintInfo, type MintInfo } from "@/lib/server/solana-balances";
import { json, jsonError, parseSolanaAddress, upstreamError } from "@/lib/server/api";

const NUMBER = /^\d+(\.\d+)?$/;

// GET /api/quote?item=<item id>&package=<face value>&mint=<token mint>
// The card price converted into the chosen token, in the card's own currency.
// Native SOL is quoted with the wrapped SOL mint.
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;

  const itemId = params.get("item");
  if (!itemId) return jsonError(400, "missing_item", "Query parameter 'item' is required.");
  const item = findItem(itemId);
  if (!item) return jsonError(404, "unknown_item", `No catalogue item '${itemId.slice(0, 64)}'.`);

  const rawPackage = params.get("package");
  if (!rawPackage) return jsonError(400, "missing_package", "Query parameter 'package' is required.");
  const packageValue = NUMBER.test(rawPackage) ? Number(rawPackage) : NaN;
  if (!isItemPackage(item, packageValue)) {
    return jsonError(
      400,
      "invalid_package",
      `'package' must be one of ${item.bitrefill.packages.join(", ")} for ${item.name}.`,
    );
  }

  const rawMint = params.get("mint");
  if (!rawMint) return jsonError(400, "missing_mint", "Query parameter 'mint' is required.");
  const mintKey = parseSolanaAddress(rawMint.trim());
  if (!mintKey) return jsonError(400, "invalid_mint", "'mint' must be a base58 Solana mint address.");
  const mint = mintKey.toBase58();

  // Decimals and UI multiplier come from the mint itself. Also rejects addresses that are not mints.
  let mintInfo: MintInfo = { decimals: 9, uiMultiplier: 1, program: "token" };
  if (mint !== WRAPPED_SOL_MINT) {
    try {
      const found = (await getMintInfo([mint])).get(mint);
      if (!found) return jsonError(404, "unknown_mint", "That address is not an SPL token mint.");
      mintInfo = found;
    } catch (e) {
      console.error("[quote] RPC failed:", e instanceof Error ? e.message : e);
      return jsonError(502, "rpc_unavailable", "Could not read the token mint from Solana. Try again shortly.");
    }
  }

  const currency = item.bitrefill.currency;
  try {
    const coins = await getCoinPrices();
    let price: number;
    let priceSource: QuoteResponse["token"]["priceSource"];
    let pricedAt = coins.fetchedAt;
    let symbol: string | null = null;
    let change24hPct: number | null = null;

    if (mint === WRAPPED_SOL_MINT) {
      price = priceIn(coins.prices[SOL_COIN_ID], currency);
      priceSource = "coin";
      symbol = "SOL";
      change24hPct = coins.prices[SOL_COIN_ID].change24hPct;
    } else {
      const onchain = (await getOnchainPrices([mint])).get(mint);
      if (!onchain) {
        return jsonError(
          404,
          "token_not_priced",
          "CoinGecko has no reliable price for this token (no price, or its pools hold under $1,000).",
        );
      }
      // CoinGecko's onchain price is per raw whole token; convert it to per UI unit.
      const usdPerUi = onchain.usd / mintInfo.uiMultiplier;
      price = currency === "USD" ? usdPerUi : usdPerUi * eurPerUsd(coins);
      priceSource = "onchain";
      change24hPct = onchain.change24hPct;
      pricedAt = Math.min(pricedAt, onchain.fetchedAt);
      try {
        const info = (await getTokenInfo([mint])).get(mint);
        symbol = info?.symbol ?? null;
      } catch (e) {
        console.error("[quote] token info lookup failed:", e instanceof Error ? e.message : e);
      }
    }

    const body: QuoteResponse = {
      item: { id: item.id, name: item.name, cardLabel: item.cardLabel },
      package: { value: packageValue, currency },
      token: { mint, symbol, decimals: mintInfo.decimals, uiMultiplier: mintInfo.uiMultiplier, price, priceSource, change24hPct },
      amount: tokenAmountFor(packageValue, price, mintInfo.decimals),
      cashback: {
        rate: fullRate(item.id),
        ...ratesFor(item.id),
        value: cashbackValue(packageValue, fullRate(item.id)),
        currency,
        company: item.stock.company,
        stockMint: item.stock.solanaMint,
      },
      pricedAt: new Date(pricedAt).toISOString(),
      priceSource: "CoinGecko",
    };
    return json(body);
  } catch (e) {
    return upstreamError(e, "quote");
  }
}
