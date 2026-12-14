// Per-IP request limits for the costly routes, on the existing Upstash Redis.
import "server-only";
import { Redis } from "@upstash/redis";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { jsonError } from "@/lib/server/api";
import { kvConfig } from "@/lib/server/env";

export const LIMITS = {
  /** Each prepare calls Jupiter, CoinGecko and the RPC. */
  "pay-prepare": { limit: 20, windowSeconds: 60 },
  /** Checkout polls fulfil every 3 seconds while a payment finalizes (about 20 a minute). */
  "order-fulfil": { limit: 60, windowSeconds: 60 },
  /** Home and Checkout read the boost pool (Checkout again when the amount or wallet changes). */
  pool: { limit: 60, windowSeconds: 60 },
  /** /debug/phantom (TEST_MODE only): each build calls Jupiter, CoinGecko and the RPC. */
  "debug-phantom": { limit: 30, windowSeconds: 60 },
} as const;

let redis: Redis | null = null;

/**
 * Returns a 429 response when this IP is over the limit for `name`, otherwise null.
 * If Redis cannot be reached the request is allowed (and logged), so an outage never blocks payments.
 */
export async function limitRequest(request: Request, name: keyof typeof LIMITS): Promise<Response | null> {
  try {
    redis ??= new Redis(kvConfig());
    const r = await rateLimit(redis, { name, key: clientIp(request.headers), ...LIMITS[name] });
    if (r.allowed) return null;
    const res = jsonError(429, "rate_limited", `Too many requests. Wait ${r.retryAfterSeconds} seconds and try again.`);
    res.headers.set("Retry-After", String(r.retryAfterSeconds));
    return res;
  } catch (e) {
    console.error(`[rate-limit] ${name} check skipped: ${e instanceof Error ? e.message : e}`);
    return null;
  }
}
