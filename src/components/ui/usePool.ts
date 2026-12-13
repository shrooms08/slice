"use client";

import { useEffect, useState } from "react";
import type { PoolResponse } from "@/lib/api-types";

/** null while loading; "unavailable" once retries ran out. */
export type PoolState = PoolResponse | null | "unavailable";

const RETRIES = 3;

/**
 * The launch boost pool from /api/pool. With an item and amount (and a wallet when connected),
 * also a preview of the rate that order would get now. Retries a failed read a few times
 * (honouring Retry-After), then reports "unavailable".
 */
export function usePool(order?: { item: string; package: number; wallet: string | null }): PoolState {
  const [data, setData] = useState<PoolState>(null);
  const query = order ? `?${new URLSearchParams({ item: order.item, package: String(order.package), ...(order.wallet ? { wallet: order.wallet } : {}) })}` : "";
  useEffect(() => {
    let live = true;
    let timer = 0;
    const load = async (attempt: number) => {
      let wait = 0;
      try {
        const r = await fetch(`/api/pool${query}`, { cache: "no-store" });
        if (r.ok) {
          const body = (await r.json()) as PoolResponse;
          if (live) setData(body);
          return;
        }
        wait = Math.min(15, Number(r.headers.get("Retry-After")) || 0) * 1000;
      } catch {}
      if (!live) return;
      if (attempt >= RETRIES) return setData("unavailable");
      timer = window.setTimeout(() => void load(attempt + 1), wait || 1500 * 2 ** attempt);
    };
    void load(0);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [query]);
  return data;
}

/** The pool data when loaded, else null. */
export const poolData = (s: PoolState): PoolResponse | null => (s && s !== "unavailable" ? s : null);
