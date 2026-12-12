// Per-IP request limits on Redis: a fixed window counted atomically (INCR, then EXPIRE on the
// first hit). Portable, unit tested with MemoryRedis.

export type RateLimitRedis = {
  eval<TArgs extends unknown[], TData = unknown>(script: string, keys: string[], args: TArgs): Promise<TData>;
};

const SCRIPT = `--slice:ratelimit
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return {n, redis.call('TTL', KEYS[1])}`;

export type RateLimitResult = { allowed: boolean; count: number; limit: number; retryAfterSeconds: number };

export async function rateLimit(
  redis: RateLimitRedis,
  opts: { name: string; key: string; limit: number; windowSeconds: number },
): Promise<RateLimitResult> {
  const windowKey = `slice:ratelimit:${opts.name}:${opts.key}`;
  const [count, ttl] = await redis.eval<[number], [number, number]>(SCRIPT, [windowKey], [opts.windowSeconds]);
  const n = Number(count);
  return {
    allowed: n <= opts.limit,
    count: n,
    limit: opts.limit,
    retryAfterSeconds: Math.max(1, Number(ttl) > 0 ? Number(ttl) : opts.windowSeconds),
  };
}

/**
 * The client IP from proxy headers. On Vercel, x-forwarded-for is set by the platform and its
 * first entry is the client. Falls back to x-real-ip, then a shared "unknown" bucket.
 */
export function clientIp(headers: { get(name: string): string | null }): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || headers.get("x-real-ip")?.trim() || "unknown";
  // Keep keys short and safe.
  return ip.replace(/[^0-9a-fA-F:.]/g, "").slice(0, 64) || "unknown";
}
