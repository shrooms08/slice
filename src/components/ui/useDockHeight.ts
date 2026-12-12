"use client";

import { useEffect, type RefObject } from "react";

/**
 * Publishes the bottom bar's height as --dock-h on <html>, so pages pad their foot by exactly
 * that much (see .frame in globals.css) and the footer and last content scroll clear of the bar.
 */
export function useDockHeight(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !("ResizeObserver" in window)) return;
    const root = document.documentElement;
    const ro = new ResizeObserver(([entry]) => {
      const h = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height;
      root.style.setProperty("--dock-h", `${Math.ceil(h)}px`);
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty("--dock-h");
    };
  }, [ref]);
}
