// Helpers shared by the API routes: input validation and consistent JSON errors.
import "server-only";
import { PublicKey } from "@solana/web3.js";
import type { ApiError } from "@/lib/api-types";
import { CoinGeckoError } from "@/lib/server/coingecko";
import { MissingEnvError } from "@/lib/server/env";

export function jsonError(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message } } satisfies ApiError, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

/** Maps an unexpected failure to a clear JSON error without leaking internals. */
export function upstreamError(e: unknown, what: string): Response {
  if (e instanceof MissingEnvError) {
    // The server log names the missing variable; the response stays generic.
    console.error(`[${what}] ${e.message}`);
    return jsonError(500, "server_misconfigured", "Pricing is not configured on the server.");
  }
  if (e instanceof CoinGeckoError) {
    console.error(`[${what}] ${e.message}`);
    const code = e.status === 429 ? "pricing_rate_limited" : "pricing_unavailable";
    return jsonError(e.status === 429 ? 503 : 502, code, "Prices from CoinGecko are unavailable right now. Try again shortly.");
  }
  console.error(`[${what}]`, e instanceof Error ? e.message : e);
  return jsonError(502, "upstream_error", `Could not load ${what}. Try again shortly.`);
}

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** Parses a Solana address (wallet or mint). Returns null when it is not a valid 32-byte base58 key. */
export function parseSolanaAddress(value: string | null): PublicKey | null {
  if (!value || !BASE58.test(value)) return null;
  try {
    const key = new PublicKey(value);
    return key.toBase58() === value ? key : null;
  } catch {
    return null;
  }
}

/** JSON success response. Not cached downstream: the server-side price cache is the only cache. */
export function json<T>(body: T): Response {
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}
