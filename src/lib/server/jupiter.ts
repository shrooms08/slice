// Jupiter Swap API V2, /build endpoint (https://developers.jup.ag/docs/api-reference/swap/build.md).
// /build returns a quote plus raw swap instructions, so Slice can assemble its own transaction:
// add the instruction that creates Slice's USDC account, a memo, and let the user pay the fees.
// Swap API V2 is ExactIn only (/build and /order); callers size the input themselves.
import "server-only";
import { isNoRouteResponse } from "@/lib/jupiter-errors";
import { jupiterApiKey } from "@/lib/server/env";

const BASE_URL = "https://api.jup.ag/swap/v2";
const TIMEOUT_MS = 15_000;

export type JupiterInstruction = {
  programId: string;
  accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[];
  data: string; // base64
};

export type JupiterBuild = {
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  /** Minimum output after slippage. The swap instruction fails onchain below this. */
  otherAmountThreshold: string;
  swapMode: string;
  slippageBps: number;
  priceImpactPct: string;
  routePlan: {
    percent?: number;
    bps?: number;
    swapInfo: { label?: string; ammKey?: string; inputMint?: string; outputMint?: string; inAmount?: string; outAmount?: string };
  }[];
  computeBudgetInstructions: JupiterInstruction[];
  setupInstructions: JupiterInstruction[];
  swapInstruction: JupiterInstruction;
  cleanupInstruction: JupiterInstruction | null;
  otherInstructions: JupiterInstruction[];
  tipInstruction: JupiterInstruction | null;
  addressesByLookupTableAddress: Record<string, string[]> | null;
};

export class JupiterError extends Error {
  constructor(
    message: string,
    readonly code: "no_route" | "jupiter_unavailable",
  ) {
    super(message);
    this.name = "JupiterError";
  }
}

// Keyless access is 0.5 requests per second, a free key 1 per second. Space calls in this process.
// The queue is bounded so a burst of requests cannot stall every checkout behind it.
const MAX_QUEUED = 8;
const g = globalThis as typeof globalThis & { __sliceJupiterGate?: Promise<void>; __sliceJupiterQueued?: number };
async function paced<T>(run: () => Promise<T>): Promise<T> {
  const queued = g.__sliceJupiterQueued ?? 0;
  if (queued >= MAX_QUEUED) throw new JupiterError("Too many swap quotes in progress.", "jupiter_unavailable");
  g.__sliceJupiterQueued = queued + 1;
  const gap = jupiterApiKey() ? 1_050 : 2_050;
  const previous = g.__sliceJupiterGate ?? Promise.resolve();
  let release!: () => void;
  g.__sliceJupiterGate = new Promise<void>((r) => (release = r));
  await previous;
  try {
    return await run();
  } finally {
    g.__sliceJupiterQueued = (g.__sliceJupiterQueued ?? 1) - 1;
    setTimeout(release, gap);
  }
}

export type BuildParams = {
  inputMint: string;
  outputMint: string;
  /** Raw base units of the input token (ExactIn). */
  amount: bigint;
  taker: string;
  slippageBps: number;
  destinationTokenAccount: string;
  maxBytes: number;
  /** Route controls (see src/lib/swap-routing.ts): DEX labels to restrict routing to. */
  dexes?: string;
  /** Maximum accounts for the swap route (1 to 64; Jupiter's default is 64). */
  maxAccounts?: number;
};

export async function jupiterBuild(p: BuildParams): Promise<JupiterBuild> {
  const query = new URLSearchParams({
    inputMint: p.inputMint,
    outputMint: p.outputMint,
    amount: p.amount.toString(),
    taker: p.taker,
    slippageBps: String(p.slippageBps),
    destinationTokenAccount: p.destinationTokenAccount,
    maxBytes: String(p.maxBytes),
    wrapAndUnwrapSol: "true",
    // Jupiter's priority fee recommendation at its highest named level (75th percentile).
    computeUnitPricePercentile: "veryHigh",
  });
  if (p.dexes) query.set("dexes", p.dexes);
  if (p.maxAccounts != null) query.set("maxAccounts", String(p.maxAccounts));
  const key = jupiterApiKey();
  return paced(async () => {
    let res: Response;
    try {
      res = await fetch(`${BASE_URL}/build?${query}`, {
        headers: { Accept: "application/json", ...(key ? { "x-api-key": key } : {}) },
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new JupiterError("Jupiter did not respond.", "jupiter_unavailable");
    }
    const text = await res.text();
    let body: unknown = null;
    try {
      body = JSON.parse(text);
    } catch {}
    const error = (body as { error?: unknown } | null)?.error;
    if (!res.ok) {
      const message = typeof error === "string" ? error : text.slice(0, 200);
      // Jupiter answers 400 "No routes found" when nothing can route the pair or the amount.
      if (isNoRouteResponse(res.status, message)) {
        throw new JupiterError("No route for this token", "no_route");
      }
      throw new JupiterError(`Jupiter responded ${res.status}: ${message}`, "jupiter_unavailable");
    }
    const build = body as JupiterBuild;
    if (!build?.swapInstruction || !build.otherAmountThreshold || !/^\d+$/.test(build.inAmount)) {
      throw new JupiterError("Jupiter returned an incomplete swap.", "jupiter_unavailable");
    }
    return build;
  });
}

/** The compute unit price (micro-lamports) Jupiter recommends in a /build response, or 0. */
export function recommendedComputeUnitPrice(build: JupiterBuild): number {
  for (const ix of build.computeBudgetInstructions ?? []) {
    const data = Buffer.from(ix.data, "base64");
    if (data[0] === 3 && data.length >= 9) return Number(data.readBigUInt64LE(1));
  }
  return 0;
}
