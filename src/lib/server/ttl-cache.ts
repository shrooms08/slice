// Small in-memory cache with a hard time-to-live, used to save CoinGecko credits.
//
// Why not `use cache`: its `revalidate` serves stale entries while refreshing in the background,
// and errors cross a serialization boundary. Here an entry is never served past its TTL,
// concurrent misses for the same key share one upstream request, and failures are never cached.
import "server-only";

type Entry = { value: unknown; expiresAt: number };

type Store = { entries: Map<string, Entry>; inflight: Map<string, Promise<unknown>> };

// On globalThis so every route in this server process shares one cache.
const g = globalThis as typeof globalThis & { __sliceTtlCache?: Store };
const store: Store = (g.__sliceTtlCache ??= { entries: new Map(), inflight: new Map() });

const MAX_ENTRIES = 5000;

function read<T>(key: string): T | undefined {
  const entry = store.entries.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    store.entries.delete(key);
    return undefined;
  }
  return entry.value as T;
}

function write(key: string, value: unknown, ttlMs: number) {
  if (store.entries.size >= MAX_ENTRIES) {
    const now = Date.now();
    for (const [k, e] of store.entries) if (e.expiresAt <= now) store.entries.delete(k);
    // Still full: drop the oldest insertions.
    for (const k of store.entries.keys()) {
      if (store.entries.size < MAX_ENTRIES) break;
      store.entries.delete(k);
    }
  }
  store.entries.set(key, { value, expiresAt: Date.now() + ttlMs });
}

/** Returns the cached value for `key`, or runs `load` once and caches its result for `ttlMs`. */
export async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = read<T>(key);
  if (hit !== undefined) return hit;
  const pending = store.inflight.get(key);
  if (pending) return pending as Promise<T>;
  const promise = load()
    .then((value) => {
      write(key, value, ttlMs);
      return value;
    })
    .finally(() => store.inflight.delete(key));
  store.inflight.set(key, promise);
  return promise;
}

/**
 * Batch version: looks up each key, then calls `loadMissing` once with only the misses.
 * `loadMissing` returns a map; keys it leaves out are cached as `null` ("known to have no value").
 */
export async function cachedMany<T>(
  namespace: string,
  keys: readonly string[],
  ttlMs: number,
  loadMissing: (missing: string[]) => Promise<Map<string, T>>,
): Promise<Map<string, T | null>> {
  const result = new Map<string, T | null>();
  const missing: string[] = [];
  for (const key of new Set(keys)) {
    const hit = read<T | null>(`${namespace}:${key}`);
    if (hit !== undefined) result.set(key, hit);
    else missing.push(key);
  }
  if (missing.length) {
    const loaded = await loadMissing(missing);
    for (const key of missing) {
      const value = loaded.get(key) ?? null;
      write(`${namespace}:${key}`, value, ttlMs);
      result.set(key, value);
    }
  }
  return result;
}
