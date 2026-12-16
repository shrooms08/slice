"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Image from "next/image";
import type { CatalogueResponse } from "@/lib/api-types";
import { CATALOGUE } from "@/lib/catalogue";
import { iconUrl, tokenInitials } from "@/lib/token-icon";

/**
 * A token's icon from CoinGecko, through next/image. No image (or it fails to load): a neutral
 * round badge with the token's first letters. `src` undefined means "still loading".
 */
export function TokenIcon({ src, symbol, size = 18, className = "" }: { src: string | null | undefined; symbol: string; size?: number; className?: string }) {
  const url = iconUrl(src);
  const [failed, setFailed] = useState<string | null>(null);
  const style = { width: size, height: size, fontSize: Math.max(7, Math.round(size * 0.4)) };
  if (src === undefined) return <span className={`token-icon token-icon-loading ${className}`} style={style} aria-hidden />;
  if (!url || failed === url) {
    return (
      <span className={`token-icon token-icon-fallback ${className}`} style={style} aria-hidden>
        {tokenInitials(symbol)}
      </span>
    );
  }
  return <Image src={url} alt="" width={size} height={size} className={`token-icon ${className}`} style={style} onError={() => setFailed(url)} />;
}

// ---------- stock icons, loaded once per page from /api/catalogue ----------

type Icons = Record<string, string | null>; // item id -> icon (null: none)
let icons: Icons | null = null;
let coinIcons: Record<string, string> = {}; // CoinGecko coin id -> icon, from the same response
let loading = false;
const listeners = new Set<() => void>();

function load() {
  if (icons || loading) return;
  loading = true;
  fetch("/api/catalogue")
    .then((r) => r.json() as Promise<CatalogueResponse>)
    .then((body) => {
      icons = Object.fromEntries((body.items ?? []).map((i) => [i.id, i.stockIcon ?? null]));
      coinIcons = body.tokenIcons ?? {};
    })
    .catch(() => {
      // Prices or icons unavailable: every badge falls back to letters.
      icons = Object.fromEntries(CATALOGUE.map((i) => [i.id, null]));
    })
    .finally(() => {
      loading = false;
      listeners.forEach((l) => l());
    });
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Icon URL per catalogue item id (null: none); undefined while loading. */
export function useStockIcons(): Icons | undefined {
  useEffect(load, []);
  return useSyncExternalStore(
    subscribe,
    () => icons ?? undefined,
    () => undefined,
  );
}

/** A coin's icon by CoinGecko id, from the same one read (null: none); undefined while loading. */
export function useCoinIcon(coingeckoId: string): string | null | undefined {
  return useStockIcons() ? (coinIcons[coingeckoId] ?? null) : undefined;
}

/** The stock token icon for a catalogue item: beside cashback lines, on stubs and floating objects. */
export function StockIcon({ itemId, size = 16, className = "" }: { itemId: string; size?: number; className?: string }) {
  const map = useStockIcons();
  const item = CATALOGUE.find((i) => i.id === itemId);
  return <TokenIcon src={map ? (map[itemId] ?? null) : undefined} symbol={item?.stock.symbol ?? itemId} size={size} className={className} />;
}
