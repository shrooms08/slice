import type { NextRequest } from "next/server";
import type { WalletToken, WalletTokensResponse } from "@/lib/api-types";
import { CATALOGUE } from "@/lib/catalogue";
import {
  eurPerUsd,
  getCoinImagesOrNone,
  getCoinPrices,
  getOnchainPrices,
  getTokenInfo,
  SOL_COIN_ID,
  WRAPPED_SOL_MINT,
  type TokenInfo,
} from "@/lib/server/coingecko";
import { getWalletBalances } from "@/lib/server/solana-balances";
import { estimateRequirements } from "@/lib/server/fee-requirement";
import { json, jsonError, parseSolanaAddress, upstreamError } from "@/lib/server/api";
import { shortenAddress } from "@/lib/format";
import { listableTokens, minTokenValueUsd } from "@/lib/checkout-tokens";
import { TEST_PRICE_USD } from "@/lib/payment";
import { isTestMode } from "@/lib/server/env";

const MAX_TOKENS = 15;
/** Wallets full of spam tokens would cost one credit per 30 mints: price at most this many. */
const MAX_MINTS_TO_PRICE = 120;
/** Priced first when a wallet holds more than MAX_MINTS_TO_PRICE mints. */
const PRIORITY_MINTS = new Set([
  ...CATALOGUE.map((item) => item.stock.solanaMint),
  WRAPPED_SOL_MINT,
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
]);

// Catalogue stocks have known names, so they never need a metadata lookup.
const KNOWN_TOKENS = new Map<string, Pick<TokenInfo, "name">>(
  CATALOGUE.map((item) => [item.stock.solanaMint, { name: `${item.stock.company} (tokenized stock)` }]),
);
// Catalogue stocks also have a CoinGecko coin id, whose coin icon is the fallback.
const STOCK_COIN_ID = new Map<string, string>(CATALOGUE.map((item) => [item.stock.solanaMint, item.stock.coingeckoId]));

// GET /api/wallet-tokens?address=<base58 wallet address>
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const raw = params.get("address");
  if (!raw) return jsonError(400, "missing_address", "Query parameter 'address' is required.");
  const owner = parseSolanaAddress(raw.trim());
  if (!owner) return jsonError(400, "invalid_address", "'address' must be a base58 Solana address.");
  const address = owner.toBase58();

  let balances;
  let solRequirement;
  try {
    [balances, solRequirement] = await Promise.all([getWalletBalances(owner), estimateRequirements(owner)]);
  } catch (e) {
    console.error("[wallet-tokens] RPC failed:", e instanceof Error ? e.message : e);
    return jsonError(502, "rpc_unavailable", "Could not read the wallet's balances from Solana. Try again shortly.");
  }

  try {
    const [coins, images] = await Promise.all([getCoinPrices(), getCoinImagesOrNone()]);
    const fx = eurPerUsd(coins);
    const sol = coins.prices[SOL_COIN_ID];
    const held = [...balances.tokens].sort(
      (a, b) => Number(PRIORITY_MINTS.has(b.mint)) - Number(PRIORITY_MINTS.has(a.mint)),
    );
    const toPrice = held.slice(0, MAX_MINTS_TO_PRICE);
    const onchain = await getOnchainPrices(toPrice.map((t) => t.mint));

    const priced: WalletToken[] = [];
    let unpriced = held.length - toPrice.length;

    if (balances.sol > 0) {
      priced.push({
        symbol: "SOL",
        name: "Solana",
        mint: WRAPPED_SOL_MINT,
        native: true,
        program: "native",
        decimals: 9,
        uiMultiplier: 1,
        balance: balances.sol,
        price: { usd: sol.usd, eur: sol.eur },
        value: { usd: balances.sol * sol.usd, eur: balances.sol * sol.eur },
        change24hPct: sol.change24hPct,
        priceSource: "coin",
        icon: images[SOL_COIN_ID] ?? null,
      });
    }

    for (const t of toPrice) {
      const p = onchain.get(t.mint);
      if (!p) {
        unpriced++;
        continue;
      }
      // CoinGecko's onchain price is per raw whole token; convert it to per UI unit.
      const usd = p.usd / t.uiMultiplier;
      const eur = usd * fx;
      priced.push({
        symbol: "",
        name: "",
        mint: t.mint,
        native: false,
        program: t.program,
        decimals: t.decimals,
        uiMultiplier: t.uiMultiplier,
        balance: t.balance,
        price: { usd, eur },
        value: { usd: t.balance * usd, eur: t.balance * eur },
        change24hPct: p.change24hPct,
        priceSource: "onchain",
      });
    }

    // TEST_MODE: any token worth the test charge plus the swap margin. Otherwise the $0.50 floor.
    const minValueUsd = minTokenValueUsd(isTestMode() ? TEST_PRICE_USD : null);
    const worthEnough = listableTokens(priced, minValueUsd);
    worthEnough.sort((a, b) => b.value.usd - a.value.usd);
    const tokens = worthEnough.slice(0, MAX_TOKENS);

    // Names and symbols only for the tokens we return. A failed lookup is not fatal.
    const needInfo = tokens.filter((t) => !t.native).map((t) => t.mint);
    let info = new Map<string, TokenInfo | null>();
    try {
      if (needInfo.length) info = await getTokenInfo(needInfo);
    } catch (e) {
      console.error("[wallet-tokens] token info lookup failed:", e instanceof Error ? e.message : e);
    }
    for (const t of tokens) {
      if (t.native) continue;
      const i = info.get(t.mint);
      t.symbol = i?.symbol ?? shortenAddress(t.mint);
      t.name = KNOWN_TOKENS.get(t.mint)?.name ?? i?.name ?? "Unknown token";
      const coinId = STOCK_COIN_ID.get(t.mint);
      t.icon = i?.image ?? (coinId ? images[coinId] : undefined) ?? null;
    }

    const oldest = Math.min(coins.fetchedAt, ...[...onchain.values()].map((p) => p?.fetchedAt ?? Infinity));
    const body: WalletTokensResponse = {
      address,
      tokens,
      omitted: {
        belowMinimum: priced.length - worthEnough.length,
        unpriced,
        overLimit: worthEnough.length - tokens.length,
      },
      minValueUsd,
      solLamports: balances.lamports,
      solRequirement,
      pricedAt: new Date(oldest).toISOString(),
      priceSource: "CoinGecko",
    };
    return json(body);
  } catch (e) {
    return upstreamError(e, "wallet token prices");
  }
}
