"use client";

import { useEffect, useRef } from "react";

export type TopoPanel = "hero" | "shop" | "checkout" | "order" | "slices" | "demo";

/** Things the line art must never sit behind (besides every line of text). */
const PROTECT =
  ".btn, .ticket, .checkout-preview, .token-list, .pay, .stub-card, .order-card, .chip, .float, .progress, .sample-label, .demo-dots, .history-list, .dock-bar, .pool-meter, input, img, .stub-ghost";
const PAD = 16;
const FEATHER = 9;

/**
 * Topographic contour lines as a faint background texture for a dark panel. The art is generated
 * by scripts/topo-art.mjs (our own noise-field contours), drifts extremely slowly on desktop
 * (transform only, paused off screen, static under reduced motion) and holds still on phones,
 * with a lighter file there. A feathered mask, built from
 * where text, buttons, tickets and the phone frame actually are, keeps it out from behind them,
 * so text contrast is never affected.
 */
export function TopoArt({ panel }: { panel: TopoPanel }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    const host = el?.parentElement;
    if (!el || !host) return;
    let timer = 0;
    const update = () => {
      const base = host.getBoundingClientRect();
      const w = Math.round(base.width);
      const h = Math.round(base.height);
      if (!w || !h) return;
      const holes: string[] = [];
      const add = (r: DOMRect) => {
        if (!r.width || !r.height) return;
        const x = Math.round(r.left - base.left - PAD);
        const y = Math.round(r.top - base.top - PAD);
        holes.push(`<rect x="${x}" y="${y}" width="${Math.round(r.width + PAD * 2)}" height="${Math.round(r.height + PAD * 2)}" rx="12"/>`);
      };
      // Every line of visible text.
      const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT, {
        acceptNode: (n) => (n.nodeValue && n.nodeValue.trim() && !n.parentElement?.closest(".topo") ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
      });
      const range = document.createRange();
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        range.selectNodeContents(n);
        for (const r of range.getClientRects()) add(r);
      }
      host.querySelectorAll<HTMLElement>(PROTECT).forEach((e) => {
        if (!e.closest(".topo")) add(e.getBoundingClientRect());
      });
      const svg =
        `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
        `<defs><filter id="f" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="${FEATHER}"/></filter>` +
        `<mask id="m"><rect width="${w}" height="${h}" fill="#fff"/><g fill="#000" filter="url(#f)">${holes.join("")}</g></mask></defs>` +
        `<rect width="${w}" height="${h}" fill="#fff" mask="url(#m)"/></svg>`;
      const url = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
      el.style.maskImage = url;
      el.style.setProperty("-webkit-mask-image", url);
      // Fixed pixel size from the top-left: if the panel resizes, the holes stay where the content
      // is (instead of stretching) until the mask is rebuilt a moment later.
      el.style.maskSize = `${w}px ${h}px`;
      el.style.setProperty("-webkit-mask-size", `${w}px ${h}px`);
      el.dataset.ready = "true";
    };
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(update, 160);
    };
    const ro = new ResizeObserver(schedule);
    ro.observe(host);
    // Rebuilt when content is added or removed, not when text changes in place: count-ups hold
    // their final size (StableText) and the mask already covers it, so a price counting up while
    // the page scrolls never re-rasterises the mask.
    const mo = new MutationObserver(schedule);
    mo.observe(host, { childList: true, subtree: true });
    window.addEventListener("resize", schedule, { passive: true });
    document.fonts?.ready.then(schedule);
    schedule();
    // The drift (desktop) pauses while the panel is off screen.
    const io = new IntersectionObserver(([e]) => {
      el.dataset.offscreen = e.isIntersecting ? "false" : "true";
    });
    io.observe(host);
    return () => {
      window.clearTimeout(timer);
      io.disconnect();
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, []);

  return (
    <div ref={ref} className="topo" aria-hidden>
      <div className={`topo-art topo-${panel}`} />
    </div>
  );
}
