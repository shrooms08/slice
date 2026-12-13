"use client";

import { useSyncExternalStore } from "react";
import type { PoolResponse } from "@/lib/api-types";
import { displayRate, type DisplayRate } from "@/lib/rate-display";
import type { PoolState } from "./usePool";

// One /api/pool read shared by everything on the page (meter, every tile, the floating tags and
// the shop sort): no request per tile. Read again when it is over a minute old.
const MAX_AGE_MS = 60_000;
const RETRIES = 3;
let state: PoolState = null;
let fetchedAt = 0;
let loading = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

async function load(attempt = 0): Promise<void> {
  loading = true;
  let wait = 0;
  try {
    const r = await fetch("/api/pool", { cache: "no-store" });
    if (r.ok) {
      state = (await r.json()) as PoolResponse;
      fetchedAt = Date.now();
      loading = false;
      return emit();
    }
    wait = Math.min(15, Number(r.headers.get("Retry-After")) || 0) * 1000;
  } catch {}
  if (attempt >= RETRIES) {
    if (state === null) state = "unavailable";
    loading = false;
    return emit();
  }
  setTimeout(() => void load(attempt + 1), wait || 1500 * 2 ** attempt);
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  if (!loading && Date.now() - fetchedAt > MAX_AGE_MS) void load();
  return () => listeners.delete(cb);
}

/** The shared pool status (null while loading, "unavailable" if it could not be read). */
export function usePoolStatus(): PoolState {
  return useSyncExternalStore(subscribe, () => state, () => null);
}

/** The rate to show for an item now: full, or its base rate with "boost paused". */
export function useDisplayRate(itemId: string): DisplayRate {
  const pool = usePoolStatus();
  return displayRate(itemId, pool && pool !== "unavailable" ? pool.boostCovered?.[itemId] : undefined);
}
