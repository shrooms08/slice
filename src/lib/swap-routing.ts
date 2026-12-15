// Which Jupiter routes payment swaps may use. Portable (no imports): shared by the server builder,
// the debug page and the tests.
//
// Jupiter Swap API V2 /build offers these route controls (developers.jup.ag/docs/api-reference/swap/build):
//   dexes         comma-separated DEX labels to restrict routing to (case sensitive; an unknown label
//                 gives "No routes found"); mutually exclusive with excludeDexes
//   excludeDexes  comma-separated DEX labels to exclude
//   maxAccounts   maximum number of accounts for the swap route, 1 to 64 (default 64)
// It has no onlyDirectRoutes (that was Metis /quote). A low maxAccounts is what keeps routes to a
// single pool: at Slice's amounts it gives one hop on every token measured.

/**
 * Long-established public AMMs, by their Jupiter labels (/swap/v1/program-id-to-label): Orca
 * Whirlpool, Raydium CLMM, CPMM ("Raydium CP") and AMM v4 ("Raydium"), Meteora DLMM, DAMM v2 and
 * dynamic pools ("Meteora"). Everything else is left out, including Jupiter Perps, lending wrappers
 * (JupLend AMM, Jupiter Lend) and proprietary market-maker pools (HumidiFi, SolFi, Tessera, ...).
 */
export const CONSERVATIVE_DEXES = [
  "Whirlpool",
  "Raydium CLMM",
  "Raydium CP",
  "Raydium",
  "Meteora DLMM",
  "Meteora DAMM v2",
  "Meteora",
] as const;

/** Account cap for conservative routes. The lowest that still routes SOL, JupUSD and USDG. */
export const CONSERVATIVE_MAX_ACCOUNTS = 24;

export type RoutingMode = "conservative" | "unrestricted";
/**
 * Why a swap used the routing it did:
 * - conservative: the allow-list had a route within the overpay margin
 * - no_conservative_route: no allow-list route under the account cap, so unrestricted routing
 * - conservative_costs_more: the allow-list route would cost the buyer more than the overpay margin
 * - requested: the caller asked for unrestricted routing (the /debug/phantom control, variant U)
 */
export type RoutingReason = "conservative" | "no_conservative_route" | "conservative_costs_more" | "requested";
export type RoutingChoice = { mode: RoutingMode; reason: RoutingReason; /** Extra input the allow-list route costs, in basis points (negative: it is cheaper). */ extraCostBps: number | null };

/** The /build query parameters for a routing mode (none for unrestricted). */
export function routeControls(mode: RoutingMode): { dexes?: string; maxAccounts?: number } {
  return mode === "conservative" ? { dexes: CONSERVATIVE_DEXES.join(","), maxAccounts: CONSERVATIVE_MAX_ACCOUNTS } : {};
}

/**
 * How much more input the conservative route needs than the unrestricted one for the same output,
 * in basis points, from the two quotes' outputs for the same input amount (ExactIn).
 */
export function extraCostBps(conservativeOut: bigint, unrestrictedOut: bigint): number {
  if (conservativeOut <= 0n) return Number.POSITIVE_INFINITY;
  return Number(((unrestrictedOut - conservativeOut) * 1_000_000n) / conservativeOut) / 100;
}

/**
 * Picks the routing for a payment swap from two quotes for the same input amount: the conservative
 * one (null when the allow-list has no route) and the unrestricted one (null when it has none).
 * Conservative wins unless it is missing or costs the buyer more than `maxOverpay` (a fraction)
 * over unrestricted routing.
 */
export function chooseRouting(conservativeOut: bigint | null, unrestrictedOut: bigint | null, maxOverpay: number): RoutingChoice {
  if (conservativeOut == null || conservativeOut <= 0n) return { mode: "unrestricted", reason: "no_conservative_route", extraCostBps: null };
  if (unrestrictedOut == null) return { mode: "conservative", reason: "conservative", extraCostBps: null };
  const bps = extraCostBps(conservativeOut, unrestrictedOut);
  // U > C * (1 + maxOverpay), in integers: the buyer would pay more than the margin extra.
  const marginBps = BigInt(Math.round(maxOverpay * 10_000));
  if (unrestrictedOut * 10_000n > conservativeOut * (10_000n + marginBps)) {
    return { mode: "unrestricted", reason: "conservative_costs_more", extraCostBps: bps };
  }
  return { mode: "conservative", reason: "conservative", extraCostBps: bps };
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

/** True when every hop is on the conservative allow-list. */
export function allHopsAllowed(hops: RouteHop[]): boolean {
  return hops.length > 0 && hops.every((h) => (CONSERVATIVE_DEXES as readonly string[]).includes(h.label));
}

/**
 * The first quote of a payment swap and the routing it uses. `quote` asks Jupiter for the same
 * input amount under a routing mode and returns null when that mode has no route. The conservative
 * quote comes first; the unrestricted quote is the comparison, and the fallback when there is no
 * conservative route. Null when neither mode has a route.
 */
export async function firstRoutedQuote<Q extends { outAmount: string }>(
  quote: (mode: RoutingMode) => Promise<Q | null>,
  maxOverpay: number,
): Promise<{ first: Q; choice: RoutingChoice } | null> {
  const conservative = await quote("conservative");
  const unrestricted = await quote("unrestricted");
  if (!conservative && !unrestricted) return null;
  const choice = chooseRouting(conservative ? BigInt(conservative.outAmount) : null, unrestricted ? BigInt(unrestricted.outAmount) : null, maxOverpay);
  return { first: choice.mode === "conservative" ? conservative! : unrestricted!, choice };
}
