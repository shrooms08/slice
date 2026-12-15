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
//   maxBytes      target size of the bare swap transaction (1 to 1232); used to ask for small swaps
//
// Size decides, routing breaks ties: Phantom's verdict tracked serialized size (clean up to 671
// bytes, blocked from 686), not the venue. Payments are built as the smallest candidate whose cost
// stays within the overpay margin of the cheapest one.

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

/** The /build query parameters for a routing mode (none for unrestricted). */
export function routeControls(mode: RoutingMode): { dexes?: string; maxAccounts?: number } {
  return mode === "conservative" ? { dexes: CONSERVATIVE_DEXES.join(","), maxAccounts: CONSERVATIVE_MAX_ACCOUNTS } : {};
}

/**
 * How much more input a route needs than another for the same output, in basis points (to 0.01),
 * from the two quotes' outputs for the same input amount (ExactIn). Negative: it is cheaper.
 */
export function extraCostBps(out: bigint, bestOut: bigint): number {
  if (out <= 0n) return Number.POSITIVE_INFINITY;
  return Number(((bestOut - out) * 1_000_000n) / out) / 100;
}

// ---------- size: Phantom flags payment transactions above roughly 675 bytes ----------

/** Final serialized size Slice aims for, with room under the roughly 675 bytes Phantom accepts. */
export const TARGET_TX_BYTES = 650;
/** Jupiter maxBytes of the first round of small candidates. */
export const FIRST_MAX_BYTES = 600;
/** maxBytes of the reference quote: the cheapest route, and the fallback when no small route exists. */
export const REFERENCE_MAX_BYTES = 900;
/** Lowest maxBytes asked for; below this Jupiter has no routes. */
export const MIN_MAX_BYTES = 400;
/** Rounds of small candidates (FIRST_MAX_BYTES, then stepping down). */
export const MAX_SIZE_ROUNDS = 3;

/** One payment transaction Slice could build: its routing, Jupiter's size target, output and final size. */
export type Candidate = { mode: RoutingMode; maxBytes: number; outAmount: bigint; bytes: number };
export type RankedCandidate<C extends Candidate> = C & { extraCostBps: number; withinTarget: boolean };

/**
 * Candidates in order of preference. All are quoted for the same input amount, so output compares
 * cost. Those costing the buyer more than `maxOverpay` (a fraction) over the cheapest candidate are
 * dropped. Then: within the size target first, smallest first; routing mode breaks a tie
 * (conservative first), then the larger output. When none is within the target, the smallest comes
 * first anyway (and is recorded as over target).
 */
export function rankCandidates<C extends Candidate>(candidates: C[], target: number, maxOverpay: number): RankedCandidate<C>[] {
  if (!candidates.length) return [];
  const best = candidates.reduce((m, c) => (c.outAmount > m ? c.outAmount : m), 0n);
  const marginBps = BigInt(Math.round(maxOverpay * 10_000));
  return candidates
    .filter((c) => c.outAmount > 0n && best * 10_000n <= c.outAmount * (10_000n + marginBps))
    .map((c) => ({ ...c, extraCostBps: extraCostBps(c.outAmount, best), withinTarget: c.bytes <= target }))
    .sort(
      (a, b) =>
        Number(b.withinTarget) - Number(a.withinTarget) ||
        a.bytes - b.bytes ||
        Number(b.mode === "conservative") - Number(a.mode === "conservative") ||
        (b.outAmount > a.outAmount ? 1 : b.outAmount < a.outAmount ? -1 : 0),
    );
}

/**
 * Jupiter maxBytes for the next round: down by at least the bytes the smallest candidate is over
 * the target (and by at least 10), in steps of 10. Null below MIN_MAX_BYTES.
 */
export function nextMaxBytes(current: number, smallestBytes: number, target: number): number | null {
  const next = Math.floor(Math.min(current - 10, current - (smallestBytes - target)) / 10) * 10;
  return next >= MIN_MAX_BYTES ? next : null;
}

/** How the swap of a payment was chosen, recorded on the quote. */
export type SwapChoice = {
  mode: RoutingMode;
  /** Jupiter maxBytes this swap was built under. */
  maxBytes: number;
  /** Extra input over the cheapest candidate, in basis points. */
  extraCostBps: number;
  /** Number of candidates compared. */
  candidates: number;
};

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
