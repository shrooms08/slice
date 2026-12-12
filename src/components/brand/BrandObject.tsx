"use client";

import { useEffect, useId, useRef } from "react";
import Link from "next/link";
import { objectFor, ObjectArt, ObjectDefs, ObjectSilhouette, paintFor, type ObjectKind } from "./objects";

const SVG_NS = "http://www.w3.org/2000/svg";
const MAX_RIPPLES = 6;
/** The drawings leave a margin in their 160 x 100 box; scale them up to fill the tile. */
const ART_SCALE = 1.18;

type Props = {
  itemId: string;
  /** Accessible name, e.g. "Xbox gift card". */
  label: string;
  /** Opens this item's checkout. Leave out inside a ticket that is already a link. */
  href?: string;
  /** tile: on a graphite card (ticket slot); icon: small, ink on a paper stub; float: free, with a light sweep. */
  variant?: "tile" | "icon" | "float";
  /** Draw a different object than the item's default (GTA 6 floats as a disc). */
  kind?: ObjectKind;
  className?: string;
};

/**
 * A catalogue item's object, in dithered dots. It tilts toward the pointer (or finger) in 3D and
 * the dots ripple under it. The pointer is tracked over the nearest [data-tilt-root] (the ticket),
 * so hovering anywhere on a ticket tilts its object. On touch, the first tap lifts the ticket
 * and slides its stub out; the second tap follows the link. Reduced motion: static.
 */
export function BrandObject({ itemId, label, href, variant = "tile", kind: kindOverride, className = "" }: Props) {
  const kind = kindOverride ?? objectFor(itemId);
  const uid = `o${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const grid = variant === "icon" ? 7 : 4;
  const paint = paintFor(uid, grid);
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const root = (el.closest("[data-tilt-root]") as HTMLElement | null) ?? el;
    const link = el.closest("a") as HTMLAnchorElement | null;
    const ripples = el.querySelector<SVGGElement>("[data-ripples]");
    let raf = 0;
    let lastRipple = 0;
    let armedByThisTap = false;
    // The object's box, read once per pointer session (not on every move) and forgotten when the
    // page scrolls or resizes.
    let rect: DOMRect | null = null;
    const forget = () => {
      rect = null;
    };

    const tilt = (x: number, y: number) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        el.style.setProperty("--rx", `${(-y * 16).toFixed(2)}deg`);
        el.style.setProperty("--ry", `${(x * 20).toFixed(2)}deg`);
      });
    };
    const ripple = (vx: number, vy: number) => {
      if (!ripples || ripples.childElementCount >= MAX_RIPPLES) return;
      const c = document.createElementNS(SVG_NS, "circle");
      c.setAttribute("cx", vx.toFixed(1));
      c.setAttribute("cy", vy.toFixed(1));
      c.setAttribute("r", "13");
      c.setAttribute("fill", "none");
      c.setAttribute("stroke", `url(#${uid}-bright)`);
      c.setAttribute("stroke-width", "3");
      c.style.transformBox = "fill-box";
      c.style.transformOrigin = "center";
      ripples.appendChild(c);
      const a = c.animate(
        [
          { transform: "scale(0.2)", opacity: 0.95 },
          { transform: "scale(1.9)", opacity: 0 },
        ],
        { duration: 720, easing: "cubic-bezier(.2,.7,.2,1)" },
      );
      a.onfinish = () => c.remove();
    };
    const move = (e: PointerEvent) => {
      const r = (rect ??= el.getBoundingClientRect());
      if (!r.width) return;
      const px = (e.clientX - r.left) / r.width;
      const py = (e.clientY - r.top) / r.height;
      const clamp = (n: number) => Math.max(-1, Math.min(1, n));
      el.dataset.tilting = "true";
      tilt(clamp(px * 2 - 1), clamp(py * 2 - 1));
      const now = performance.now();
      if (px >= 0 && px <= 1 && py >= 0 && py <= 1 && now - lastRipple > 110) {
        lastRipple = now;
        ripple(80 + (px * 160 - 80) / ART_SCALE, 50 + (py * 100 - 50) / ART_SCALE);
      }
    };
    const rest = () => {
      // Back to rest: the transition settles the tilt; will-change goes with data-tilting.
      delete el.dataset.tilting;
      rect = null;
      tilt(0, 0);
    };
    const touchEnd = (e: PointerEvent) => {
      if (e.pointerType === "touch") rest();
    };

    // Touch: first tap opens the ticket (lift + stub out), second tap follows the link.
    const tapTarget = link ?? root;
    const down = (e: PointerEvent) => {
      if (e.pointerType !== "touch") return;
      if (!reduced) move(e);
      if (link && !reduced && tapTarget.dataset.active !== "true") {
        tapTarget.dataset.active = "true";
        armedByThisTap = true;
      }
    };
    const click = (e: MouseEvent) => {
      if (armedByThisTap) {
        e.preventDefault();
        armedByThisTap = false;
      }
    };
    const cancel = () => {
      armedByThisTap = false;
      delete tapTarget.dataset.active;
      rest();
    };
    const outside = (e: PointerEvent) => {
      if (!tapTarget.contains(e.target as Node)) {
        armedByThisTap = false;
        delete tapTarget.dataset.active;
      }
    };

    // Pointer listeners never call preventDefault, so they are passive; the click handler is not.
    const passive = { passive: true } as const;
    tapTarget.addEventListener("pointerdown", down, passive);
    tapTarget.addEventListener("click", click, true);
    tapTarget.addEventListener("pointercancel", cancel, passive);
    document.addEventListener("pointerdown", outside, passive);
    window.addEventListener("scroll", forget, { passive: true, capture: true });
    window.addEventListener("resize", forget, passive);
    if (!reduced) {
      root.addEventListener("pointermove", move, passive);
      root.addEventListener("pointerleave", rest, passive);
      root.addEventListener("pointerup", touchEnd, passive);
    }
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", forget, { capture: true });
      window.removeEventListener("resize", forget);
      tapTarget.removeEventListener("pointerdown", down);
      tapTarget.removeEventListener("click", click, true);
      tapTarget.removeEventListener("pointercancel", cancel);
      document.removeEventListener("pointerdown", outside);
      root.removeEventListener("pointermove", move);
      root.removeEventListener("pointerleave", rest);
      root.removeEventListener("pointerup", touchEnd);
    };
  }, [uid]);

  const svg = (
    <svg viewBox="0 0 160 100" aria-hidden focusable="false" className="obj-svg">
      <defs>
        <ObjectDefs uid={uid} grid={grid} />
        <clipPath id={`${uid}-clip`}>
          <ObjectSilhouette kind={kind} />
        </clipPath>
        {variant === "float" && (
          <>
            <linearGradient id={`${uid}-sheen-grad`} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" stopColor="#fff" stopOpacity="0" />
              <stop offset="0.5" stopColor="#fff" stopOpacity="1" />
              <stop offset="1" stopColor="#fff" stopOpacity="0" />
            </linearGradient>
            <mask id={`${uid}-sheen`} maskUnits="userSpaceOnUse" x="-80" y="-40" width="320" height="180">
              <rect className="obj-sheen-band" x="-70" y="-40" width="46" height="180" fill={`url(#${uid}-sheen-grad)`} />
            </mask>
          </>
        )}
      </defs>
      <g transform={`translate(80 50) scale(${ART_SCALE}) translate(-80 -50)`}>
        <ObjectArt kind={kind} paint={paint} />
        {variant === "float" && (
          // A soft light sweep: extra bright dots, shown only where a moving band lets them through.
          <g clipPath={`url(#${uid}-clip)`}>
            <rect x="0" y="0" width="160" height="100" fill={`url(#${uid}-bright)`} mask={`url(#${uid}-sheen)`} />
          </g>
        )}
        <g data-ripples="" clipPath={`url(#${uid}-clip)`} />
      </g>
    </svg>
  );
  const cls = `obj obj-${variant} ${className}`;

  if (href) {
    return (
      <Link ref={ref as React.Ref<HTMLAnchorElement>} href={href} className={cls} aria-label={`${label}: open checkout`}>
        {svg}
      </Link>
    );
  }
  return (
    <div ref={ref as React.Ref<HTMLDivElement>} className={cls} role="img" aria-label={label}>
      {svg}
    </div>
  );
}
