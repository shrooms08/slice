// Response shapes of Slice's own API routes. Shared by the routes and the screens.
import type { CatalogueItem, Currency } from "@/lib/catalogue";
import type { Requirement } from "@/lib/fee-requirement";
import type { RouteHop, RoutingMode } from "@/lib/swap-routing";

/** A price in both currencies Slice sells in. */
export type FiatPrice = { usd: number; eur: number };

export type ApiError = { error: { code: string; message: string } };

export type CatalogueResponse = {
  /** The highest full rate in the catalogue ("Up to 5% back"). */
  maxCashbackRate: number;
  items: (CatalogueItem & {
    /** Base and launch boost rates; `cashbackRate` is their sum. */
    baseRate: number;
    boostRate: number;
    cashbackRate: number;
    stockPrice: (FiatPrice & { change24hPct: number | null }) | null;
    /** The stock token's icon from CoinGecko (coin `image`), or null: show a letter badge. */
    stockIcon: string | null;
  })[];
  pricedAt: string;
  priceSource: "CoinGecko";
  /** CoinGecko coin images by coin id (SOL, the stocks and the demo's sample tokens). */
  tokenIcons?: Record<string, string>;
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
  /** Token icon from CoinGecko, when it has one. Missing or null: show a letter badge. */
  icon?: string | null;
  /** "coin" = CoinGecko coin price, "onchain" = CoinGecko onchain (GeckoTerminal) price by mint. */
  priceSource: "coin" | "onchain";
};

export type WalletTokensResponse = {
  address: string;
  tokens: WalletToken[];
  /** Tokens left out: worth under the minimum, no price, or past the limit. */
  omitted: { belowMinimum: number; unpriced: number; overLimit: number };
  minValueUsd: number;
  /** The wallet's SOL balance in lamports, even when SOL itself is not listed. */
  solLamports: number;
  /**
   * Estimated SOL (lamports) needed besides the amount paid, per payment route, for this wallet.
   * /api/pay/prepare computes the exact value for the transaction it builds.
   */
  solRequirement: { sol: Requirement; usdc: Requirement; token: Requirement };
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
    /** 24 hour price change in percent, in USD terms. */
    change24hPct: number | null;
  };
  /** Amount of the token the card costs, in UI units, rounded up to the token's decimals. */
  amount: number;
  cashback: {
    /** The item's full rate (base plus launch boost): what a boosted order earns. */
    rate: number;
    baseRate: number;
    boostRate: number;
    /** Cashback on the card value at the full rate. */
    value: number;
    currency: Currency;
    company: string;
    stockMint: string;
  };
  pricedAt: string;
  priceSource: "CoinGecko";
};

export type PrepareRequest = { item: string; package: number; mint: string; payer: string };

export type PrepareResponse = {
  /** Signed reference binding item, package, payer, mint, amounts and expiry. Pass it to /api/pay/verify. */
  reference: string;
  /** Sign and send before this time (ISO). */
  expiresAt: string;
  /** Unsigned v0 transaction, base64. The payer is the fee payer and the only signer. */
  transaction: string;
  blockhash: string;
  lastValidBlockHeight: number;
  pay: {
    mint: string;
    symbol: string;
    decimals: number;
    uiMultiplier: number;
    /** What the wallet will show leaving, in UI units. */
    amount: number;
    /** The same amount in raw base units, as put in the transaction. */
    amountRaw: string;
  };
  usdcDue: { amount: number; amountRaw: string };
  listPrice: { value: number; currency: Currency };
  /** The cashback rate this payment earns, locked in the reference (fractions). */
  cashback: { base: number; boost: number; total: number; noBoost?: "pool" | "cap" };
  testMode: boolean;
  route:
    | { kind: "transfer" }
    | {
        kind: "jupiter";
        /** Smallest USDC amount the swap can deliver; the swap fails onchain below this. */
        minUsdcOutRaw: string;
        expectedUsdcOutRaw: string;
        slippageBps: number;
        priceImpactPct: number;
        venues: string[];
        /** Routing of the chosen candidate (the conservative allow-list or unrestricted); size decides, this breaks ties. */
        routing: RoutingMode;
        /** Jupiter maxBytes the swap was built under. */
        maxBytes: number;
        /** Extra input over the cheapest candidate, in basis points. */
        extraCostBps: number;
        /** Number of candidates compared. */
        candidates: number;
        hops: RouteHop[];
      };
  /** Final serialized size of the transaction, against Slice's target (Phantom flags larger ones). */
  size: { bytes: number; target: number; overTarget: boolean; sliceLookupTable: boolean };
  /** True when this transaction also creates Slice's USDC account (the payer funds its rent). */
  createsSliceUsdcAccount: boolean;
  /** SOL (lamports) the payer needs besides the amount it pays, for this exact transaction. */
  solRequirement: Requirement;
  /** Priority fee the transaction carries (capped at 0.0001 SOL); included in solRequirement. */
  priorityFee: { microLamportsPerComputeUnit: number; computeUnitLimit: number; lamports: number };
  simulation: { unitsConsumed: number };
};

export type VerifyRequest = { signature: string; reference: string };

export type VerifyReason =
  /** Not on chain yet, and it can still land: keep waiting. */
  | "not_found"
  /** Its blockhash expired and the network has no record of it: nothing was paid. */
  | "never_landed"
  | "transaction_failed"
  | "payer_mismatch"
  | "reference_mismatch"
  | "payment_short"
  /** Quote from another environment, or from test mode when the server is live (or the reverse). */
  | "wrong_mode";

export type VerifyResponse =
  | { paid: true; signature: string; usdcReceivedRaw: string; usdcDueRaw: string; testMode: boolean }
  | { paid: false; signature: string; reason: VerifyReason; message: string };

export type SliceOrderSummary = {
  id: string;
  createdAt: string;
  status: string;
  testMode: boolean;
  itemName: string;
  package: { value: number; currency: Currency };
  /** rate: the total rate the order earned (5% for orders made before per-brand rates). */
  cashback: { amountUi: number | null; usdValue: number | null; symbol: string; rate: number };
};

export type SlicesResponse = {
  address: string;
  /** Only stocks the wallet holds. Amounts in UI units, prices per UI unit. */
  holdings: import("@/lib/slices").Holding[];
  orders: SliceOrderSummary[];
  pricedAt: string;
  priceSource: "CoinGecko";
};

/** GET /api/pool: the launch boost pool, in US dollars, and an optional rate preview. */
export type PoolResponse = {
  budgetUsd: number;
  reservedUsd: number;
  paidUsd: number;
  leftUsd: number;
  /** Whole percent of the budget left (0-100): the site shows only this. */
  percentLeft: number;
  /** Per item: can the pool still cover its boost on its smallest order? (tiles show the base rate if not) */
  boostCovered: Record<string, boolean>;
  /** With ?item=&package=[&wallet=]: the rate this order would get right now (not held). */
  preview?: { baseRate: number; boostRate: number; boosted: boolean; rate: number; noBoost?: "pool" | "cap" };
};
