// Which Jupiter venues payment swaps go through. Portable (no imports): shared by the server
// builder, the debug page and the tests.
//
// Jupiter Swap API V2 /build route controls (developers.jup.ag/docs/api-reference/swap/build):
//   dexes         comma-separated venue labels to restrict routing to (case sensitive; an unknown
//                 label gives "No routes found"); mutually exclusive with excludeDexes
//   excludeDexes  comma-separated venue labels to exclude
//   maxBytes      target size of the bare swap (1 to 1232)
// Labels: /swap/v1/program-id-to-label.
//
// Why venues: across 28 labelled Phantom attempts the verdict followed the swap venue without
// exception. Concentrated-liquidity venues (Meteora DLMM, Raydium CLMM, Whirlpool) and Perps were
// blocked every time, at any size (a 635-byte DLMM route too); Raydium's classic AMM, Meteora DAMM
// v2, 1DEX, BisonFi and JupLend AMM were clean every time, also padded to 700 and 740 bytes.

/** How a venue prices a swap. */
export type VenueKind =
  | "constant-product"
  | "stable"
  | "prop-amm"
  | "lending-amm"
  | "clmm"
  | "bin"
  | "orderbook"
  | "perps"
  | "bonding-curve"
  | "lst"
  | "vault"
  | "rfq"
  | "other";

/**
 * Kinds Slice never routes through when any alternative exists: concentrated liquidity (ticks),
 * bins, order books (price ticks) and perpetuals. Phantom blocked every such route tested.
 */
export const BLOCKED_KINDS: readonly VenueKind[] = ["clmm", "bin", "orderbook", "perps"];

/**
 * Every venue label Jupiter lists (15 December 2026), by kind, from each venue's documentation,
 * DefiLlama and, where those were thin, the deployed program's code. A label Jupiter adds later is
 * not here: it is neither preferred nor blocked until classified.
 */
export const VENUE_KINDS: Readonly<Record<string, VenueKind>> = {
  // Concentrated liquidity (tick ranges)
  Whirlpool: "clmm",
  "Raydium CLMM": "clmm",
  Invariant: "clmm",
  PancakeSwap: "clmm",
  Byreal: "clmm",
  // Bins (DLMM style)
  "Meteora DLMM": "bin",
  "Meteora DLMM Pro": "bin",
  "Saros DLMM": "bin",
  // Order books
  "OpenBook V2": "orderbook",
  Manifest: "orderbook",
  Deriverse: "orderbook",
  Archer: "orderbook",
  // Perpetuals
  Perps: "perps",
  // Constant product and weighted pools
  Raydium: "constant-product",
  "Raydium CP": "constant-product",
  Meteora: "constant-product",
  "Meteora DAMM v2": "constant-product",
  "Orca V1": "constant-product",
  "Orca V2": "constant-product",
  "Pump.fun Amm": "constant-product",
  "Token Swap": "constant-product",
  Aldrin: "constant-product",
  Bonkswap: "constant-product",
  Guacswap: "constant-product",
  FluxBeam: "constant-product",
  Saros: "constant-product",
  StepN: "constant-product",
  Penguin: "constant-product",
  DexLab: "constant-product",
  MetaDAO: "constant-product",
  Omnipair: "constant-product",
  Heaven: "constant-product",
  "send.fun AMM": "constant-product",
  "Stabble Weighted Swap": "constant-product",
  "1DEX": "constant-product", // weighted pools (its Solana program; unrelated to the EOS 1DEX)
  Gavel: "constant-product",
  "Scale Amm": "constant-product",
  // Stable curves
  Saber: "stable",
  "Saber (Decimals)": "stable",
  Mercurial: "stable",
  Stableswap: "stable",
  "Stabble Stable Swap": "stable",
  Perena: "stable",
  // Proprietary / oracle-priced market makers
  BisonFi: "prop-amm",
  HumidiFi: "prop-amm",
  "SolFi V2": "prop-amm",
  TesseraV: "prop-amm",
  ZeroFi: "prop-amm",
  "GoonFi V2": "prop-amm",
  Obsidian: "prop-amm",
  AlphaQ: "prop-amm",
  Aquifer: "prop-amm",
  Quantum: "prop-amm",
  WhaleStreet: "prop-amm",
  Kipseli: "prop-amm",
  Hadron: "prop-amm",
  Denali: "prop-amm",
  Riptide: "prop-amm",
  Quay: "prop-amm",
  BinaryFi: "prop-amm",
  Flux: "prop-amm",
  Flint: "prop-amm",
  Scorch: "prop-amm",
  TaurusFi: "prop-amm",
  // Lending-backed
  "JupLend AMM": "lending-amm",
  "Jupiter Lend Earn": "vault",
  "Jupiter Lend Referral": "vault",
  // Launchpads (bonding curves)
  "Pump.fun": "bonding-curve",
  "Dynamic Bonding Curve": "bonding-curve",
  "Raydium Launchlab": "bonding-curve",
  "Boop.fun": "bonding-curve",
  Moonit: "bonding-curve",
  MemeFun: "bonding-curve",
  Virtuals: "bonding-curve",
  "send.fun Launchpad": "bonding-curve",
  Trends: "bonding-curve",
  Trench: "bonding-curve",
  "Scale Vmm": "bonding-curve",
  Rise: "bonding-curve",
  // Liquid staking
  Sanctum: "lst",
  "Sanctum Infinity": "lst",
  "Sanctum Prop S": "lst",
  "Sanctum Reserve V2": "lst",
  "Sanctum SOLS": "lst",
  VaultLiquidUnstake: "lst",
  Solayer: "lst",
  // Vaults, wrappers and protocol mints
  Carrot: "vault",
  Huma: "vault",
  Voltr: "vault",
  "Hylo Exchange": "other", // mint and redeem at oracle prices
  "Perena Star V2": "vault",
  "M Swap": "other", // 1:1 wrapper swap between M extensions
  "BisonFi Predict": "other", // prediction market
  "Helium Network": "other",
  XOrca: "vault",
  "The Fantastical Finance Factory": "other",
  "The Fantastical Finance Factory Vault": "vault",
  // Request for quote
  JupiterRfqV2: "rfq",
};

/** Venues Phantom simulated cleanly every time they were tested. Tier 1 uses only these. */
export const PREFERRED_VENUES = ["Raydium", "Meteora DAMM v2", "1DEX", "BisonFi", "JupLend AMM"] as const;

/** Every classified venue of a blocked kind, by label. Tier 2 excludes these. */
export const BLOCKED_VENUES: readonly string[] = Object.entries(VENUE_KINDS)
  .filter(([, kind]) => BLOCKED_KINDS.includes(kind))
  .map(([label]) => label);

export function venueKind(label: string): VenueKind | null {
  return VENUE_KINDS[label] ?? null;
}

export function isBlockedVenue(label: string): boolean {
  const kind = venueKind(label);
  return kind != null && BLOCKED_KINDS.includes(kind);
}

/**
 * Routing tiers, tried in order:
 *   1  preferred venues only
 *   2  any venue except the blocked kinds
 *   3  unrestricted: may warn in Phantom (recorded on the quote)
 */
export type RoutingTier = 1 | 2 | 3;

export const TIER_LABELS: Readonly<Record<RoutingTier, string>> = {
  1: "preferred venues",
  2: "no blocked venues",
  3: "unrestricted, may warn in Phantom",
};

/** The /build query parameters for a tier, or for one forced venue (the /debug/phantom venue picker). */
export function tierControls(tier: RoutingTier | { venue: string }): { dexes?: string; excludeDexes?: string } {
  if (typeof tier === "object") return { dexes: tier.venue };
  if (tier === 1) return { dexes: PREFERRED_VENUES.join(",") };
  if (tier === 2) return { excludeDexes: BLOCKED_VENUES.join(",") };
  return {};
}

/**
 * True when a quote's output is within `maxOverpay` (a fraction) of `fairOut`, the USDC the input is
 * worth at the market price: the buyer pays at most the margin more than the market rate.
 */
export function withinMargin(out: bigint, fairOut: bigint, maxOverpay: number): boolean {
  const marginBps = BigInt(Math.round(maxOverpay * 10_000));
  return out * (10_000n + marginBps) >= fairOut * 10_000n;
}

export type TierStep = { tier: RoutingTier; result: "used" | "no_route" | "costs_more" };

/**
 * Quotes the tiers in order (`quote` returns null when a tier has no route) and returns the first
 * whose output is within the overpay margin of the market value `fairOut`. A normal payment makes
 * one quote; two when tier 1 has nothing.
 *
 * When no tier is within the margin of `fairOut` (the market price itself may be off), the lowest
 * tier within the margin of the best quote found is used instead. Null when no tier has a route.
 */
export async function routeByTier<Q extends { outAmount: string }>(
  quote: (tier: RoutingTier) => Promise<Q | null>,
  fairOut: bigint,
  maxOverpay: number,
): Promise<{ quote: Q; tier: RoutingTier; steps: TierStep[] } | null> {
  const found: { tier: RoutingTier; quote: Q }[] = [];
  const steps: TierStep[] = [];
  for (const tier of [1, 2, 3] as const) {
    const q = await quote(tier);
    if (!q) {
      steps.push({ tier, result: "no_route" });
      continue;
    }
    if (withinMargin(BigInt(q.outAmount), fairOut, maxOverpay)) {
      steps.push({ tier, result: "used" });
      return { quote: q, tier, steps };
    }
    steps.push({ tier, result: "costs_more" });
    found.push({ tier, quote: q });
  }
  if (!found.length) return null;
  const best = found.reduce((m, f) => (BigInt(f.quote.outAmount) > m ? BigInt(f.quote.outAmount) : m), 0n);
  const pick = found.find((f) => withinMargin(BigInt(f.quote.outAmount), best, maxOverpay))!;
  steps[steps.findIndex((s) => s.tier === pick.tier)] = { tier: pick.tier, result: "used" };
  return { quote: pick.quote, tier: pick.tier, steps };
}

/**
 * How much more input a route needs than another for the same output, in basis points (to 0.01),
 * from the two quotes' outputs for the same input amount (ExactIn). Negative: it is cheaper.
 */
export function extraCostBps(out: bigint, bestOut: bigint): number {
  if (out <= 0n) return Number.POSITIVE_INFINITY;
  return Number(((bestOut - out) * 1_000_000n) / out) / 100;
}

/** One hop of a Jupiter route, as the debug page and the quote show it. */
export type RouteHop = { label: string; pool: string; inputMint: string; outputMint: string; percent: number };

type PlanStep = { percent?: number; bps?: number; swapInfo: { label?: string; ammKey?: string; inputMint?: string; outputMint?: string } };

/** The hops of a Jupiter routePlan. */
export function routeHops(plan: PlanStep[]): RouteHop[] {
  return plan.map((s) => ({
    label: s.swapInfo.label ?? "unknown",
    pool: s.swapInfo.ammKey ?? "",
    inputMint: s.swapInfo.inputMint ?? "",
    outputMint: s.swapInfo.outputMint ?? "",
    percent: s.percent ?? (s.bps != null ? s.bps / 100 : 100),
  }));
}
