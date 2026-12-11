// CoinGecko Pro API client. Server-only: the key goes in a request header and nowhere else.
// Endpoints (https://docs.coingecko.com/llms.txt):
//   GET /simple/price                                              coin prices by CoinGecko id
//   GET /onchain/simple/networks/{network}/token_price/{addresses} token prices by mint (USD only)
//   GET /onchain/networks/{network}/tokens/multi/{addresses}       token name, symbol, decimals
import "server-only";
import { CATALOGUE } from "@/lib/catalogue";
import type { FiatPrice } from "@/lib/api-types";
import { coingeckoApiKey } from "@/lib/server/env";
import { cached, cachedMany } from "@/lib/server/ttl-cache";

const BASE_URL = "https://pro-api.coingecko.com/api/v3";
const NETWORK = "solana";
/** Prices are cached for 60 seconds to save API credits. */
const PRICE_TTL_MS = 60_000;
/** Token names and symbols barely change, so they are kept longer. */
const TOKEN_INFO_TTL_MS = 24 * 60 * 60_000;
/** Addresses per onchain request: 30 below the Analyst plan (100 at Analyst and above). */
const ADDRESS_BATCH = 30;
const TIMEOUT_MS = 10_000;
/**
 * Onchain prices from pools holding less than this (all pools of the token combined) are ignored.
 * Thin or empty pools give wild prices: one tokenized stock with $0 in reserves priced at $3.3M.
 * Paying with such a token would be paying with a made-up number.
 */
export const MIN_POOL_RESERVE_USD = 1_000;

export const SOL_COIN_ID = "solana";
export const WRAPPED_SOL_MINT = "So11111111111111111111111111111111111111112";

/** Every coin id Slice prices, fetched in one request so all routes share one cache entry. */
const COIN_IDS = [SOL_COIN_ID, ...CATALOGUE.map((item) => item.stock.coingeckoId)].sort();

export class CoinGeckoError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "CoinGeckoError";
  }
}

async function cgGet(path: string, query: Record<string, string> = {}): Promise<unknown> {
  const url = new URL(BASE_URL + path);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  let res: Response;
  try {
    res = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json", "x-cg-pro-api-key": coingeckoApiKey() },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    const reason = e instanceof Error && e.name === "TimeoutError" ? "timed out" : "network error";
    throw new CoinGeckoError(`CoinGecko request ${reason}`, 0);
  }
  if (!res.ok) {
    // Body text is CoinGecko's error message; it never contains our key (the key is only in a header).
    const detail = (await res.text().catch(() => "")).slice(0, 200);
    throw new CoinGeckoError(`CoinGecko responded ${res.status}${detail ? `: ${detail}` : ""}`, res.status);
  }
  return res.json();
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
};

const chunk = <T>(list: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size));

// ---------- coin prices (SOL + catalogue stocks) ----------

export type CoinPrice = FiatPrice & { change24hPct: number | null };
export type CoinPrices = { prices: Record<string, CoinPrice>; fetchedAt: number };

/** USD and EUR prices for SOL and every catalogue stock. One request per 60 seconds at most. */
export function getCoinPrices(): Promise<CoinPrices> {
  return cached(`cg:simple-price:${COIN_IDS.join(",")}`, PRICE_TTL_MS, async () => {
    const json = (await cgGet("/simple/price", {
      ids: COIN_IDS.join(","),
      vs_currencies: "usd,eur",
      include_24hr_change: "true",
      include_last_updated_at: "true",
    })) as Record<string, Record<string, unknown>>;
    const prices: Record<string, CoinPrice> = {};
    for (const id of COIN_IDS) {
      const row = json?.[id];
      const usd = num(row?.usd);
      const eur = num(row?.eur);
      if (usd && usd > 0 && eur && eur > 0) prices[id] = { usd, eur, change24hPct: num(row?.usd_24h_change) };
    }
    if (!prices[SOL_COIN_ID]) throw new CoinGeckoError("CoinGecko returned no SOL price", 502);
    return { prices, fetchedAt: Date.now() };
  });
}

/**
 * EUR per 1 USD, taken from CoinGecko's own SOL quotes in both currencies (CoinGecko converts
 * fiat with one FX rate, so the ratio is that rate). Saves a separate exchange-rate request.
 */
export function eurPerUsd(coins: CoinPrices): number {
  const sol = coins.prices[SOL_COIN_ID];
  return sol.eur / sol.usd;
}

// ---------- onchain token prices by mint ----------

export type OnchainPrice = { usd: number; change24hPct: number | null; fetchedAt: number };

/**
 * USD price (per raw whole token) and 24h change per mint. Mints CoinGecko cannot price, or whose
 * pools hold less than MIN_POOL_RESERVE_USD, map to `null`.
 */
export function getOnchainPrices(mints: readonly string[]): Promise<Map<string, OnchainPrice | null>> {
  return cachedMany<OnchainPrice>("cg:onchain-price", mints, PRICE_TTL_MS, async (missing) => {
    const out = new Map<string, OnchainPrice>();
    const byLower = new Map(missing.map((m) => [m.toLowerCase(), m]));
    const responses = await Promise.all(
      chunk(missing, ADDRESS_BATCH).map(
        (batch) =>
          cgGet(`/onchain/simple/networks/${NETWORK}/token_price/${batch.join(",")}`, {
            include_24hr_price_change: "true",
            include_total_reserve_in_usd: "true",
          }) as Promise<{ data?: { attributes?: OnchainPriceAttributes } }>,
      ),
    );
    const fetchedAt = Date.now();
    for (const json of responses) {
      const attrs = json?.data?.attributes;
      for (const [addr, rawPrice] of Object.entries(attrs?.token_prices ?? {})) {
        const mint = byLower.get(addr.toLowerCase());
        const usd = num(rawPrice);
        const reserve = num(attrs?.total_reserve_in_usd?.[addr]) ?? 0;
        if (!mint || !usd || usd <= 0 || reserve < MIN_POOL_RESERVE_USD) continue;
        out.set(mint, { usd, change24hPct: num(attrs?.h24_price_change_percentage?.[addr]), fetchedAt });
      }
    }
    return out;
  });
}

type OnchainPriceAttributes = {
  token_prices?: Record<string, unknown>;
  h24_price_change_percentage?: Record<string, unknown>;
  total_reserve_in_usd?: Record<string, unknown>;
};

// ---------- onchain token info (name, symbol, decimals) ----------

export type TokenInfo = { name: string; symbol: string; decimals: number | null };

/** Name, symbol and decimals per mint. Unknown mints map to `null`. */
export function getTokenInfo(mints: readonly string[]): Promise<Map<string, TokenInfo | null>> {
  return cachedMany<TokenInfo>("cg:token-info", mints, TOKEN_INFO_TTL_MS, async (missing) => {
    const out = new Map<string, TokenInfo>();
    const byLower = new Map(missing.map((m) => [m.toLowerCase(), m]));
    const responses = await Promise.all(
      chunk(missing, ADDRESS_BATCH).map(
        (batch) =>
          cgGet(`/onchain/networks/${NETWORK}/tokens/multi/${batch.join(",")}`) as Promise<{
            data?: { attributes?: { address?: string; name?: string; symbol?: string; decimals?: unknown } }[];
          }>,
      ),
    );
    for (const json of responses) {
      for (const row of json?.data ?? []) {
        const a = row?.attributes;
        const mint = a?.address ? byLower.get(a.address.toLowerCase()) : undefined;
        if (!mint || !a?.symbol) continue;
        const symbol = decodeEntities(a.symbol);
        out.set(mint, { name: decodeEntities(a.name || a.symbol), symbol, decimals: num(a.decimals) });
      }
    }
    return out;
  });
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'" };

/** CoinGecko returns some token names HTML-escaped ("Procter &amp; Gamble"). */
function decodeEntities(text: string): string {
  return text.replace(/&(amp|lt|gt|quot|#39|apos);/g, (_, name: string) => ENTITIES[name]);
}
