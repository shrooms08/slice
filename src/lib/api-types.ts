// Response shapes of Slice's own API routes. Shared by the routes and the screens.
import type { CatalogueItem, Currency } from "@/lib/catalogue";

/** A price in both currencies Slice sells in. */
export type FiatPrice = { usd: number; eur: number };

export type ApiError = { error: { code: string; message: string } };

export type CatalogueResponse = {
  cashbackRate: number;
  items: (CatalogueItem & {
    stockPrice: (FiatPrice & { change24hPct: number | null }) | null;
  })[];
  pricedAt: string;
  priceSource: "CoinGecko";
};

export type WalletToken = {
  symbol: string;
  name: string;
  /** SPL mint. Native SOL uses the wrapped SOL mint and sets `native: true`. */
  mint: string;
  native: boolean;
  /** "token" or "token-2022"; "native" for SOL. */
  program: "native" | "token" | "token-2022";
  decimals: number;
  /**
   * UI units per raw whole token. Not 1 when a Token-2022 mint uses a scaled UI amount, as
   * tokenized stocks do for splits and dividends (NFLXx: 10 after Netflix's 10-for-1 split).
   * `balance`, `price` and quoted amounts are in UI units, as wallets display them.
   * Raw base units = UI amount / uiMultiplier * 10^decimals.
   */
  uiMultiplier: number;
  /** In UI units. */
  balance: number;
  /** Per UI unit. */
  price: FiatPrice;
  value: FiatPrice;
  /** 24 hour price change in percent, in USD terms. */
  change24hPct: number | null;
  /** "coin" = CoinGecko coin price, "onchain" = CoinGecko onchain (GeckoTerminal) price by mint. */
  priceSource: "coin" | "onchain";
};

export type WalletTokensResponse = {
  address: string;
  tokens: WalletToken[];
  /** Tokens left out: worth under the minimum, no price, or past the limit. */
  omitted: { belowMinimum: number; unpriced: number; overLimit: number };
  minValueUsd: number;
  pricedAt: string;
  priceSource: "CoinGecko";
};

export type QuoteResponse = {
  item: { id: string; name: string; cardLabel: string };
  package: { value: number; currency: Currency };
  token: {
    mint: string;
    symbol: string | null;
    decimals: number;
    /** UI units per raw whole token; see WalletToken.uiMultiplier. */
    uiMultiplier: number;
    /** Token price per UI unit, in the card's currency. */
    price: number;
    priceSource: "coin" | "onchain";
  };
  /** Amount of the token the card costs, in UI units, rounded up to the token's decimals. */
  amount: number;
  cashback: {
    rate: number;
    value: number;
    currency: Currency;
    company: string;
    stockMint: string;
  };
  pricedAt: string;
  priceSource: "CoinGecko";
};
