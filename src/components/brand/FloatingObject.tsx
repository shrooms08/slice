"use client";

import type { CSSProperties } from "react";
import Link from "next/link";
import { CATALOGUE, ratePercent } from "@/lib/catalogue";
import { useDisplayRate } from "@/components/ui/poolStatus";
import { StockIcon } from "@/components/ui/TokenIcon";
import { BrandObject } from "./BrandObject";
import { FLOAT_OBJECT, type ObjectKind } from "./objects";

export type FloatPlacement = {
  itemId: string;
  /** Position in the hero (any of left/right/top/bottom) and the object's width. */
  at: Pick<CSSProperties, "left" | "right" | "top" | "bottom" | "width">;
  /** Resting rotation, degrees. */
  rot: number;
  /** Drift within the object's own zone: how far, and how long one sweep takes. */
  dx: number;
  dy: number;
  dur: number;
  delay: number;
  /** Phones: no resting tag (it would sit on text); it shows only when the object is opened. */
  compact?: boolean;
  /** Draw another object than the item's floating default (the sixth float is a controller). */
  kind?: ObjectKind;
  /** Only where there is room for it (1280px and up). */
  wide?: boolean;
};

/**
 * A floating catalogue object: dotted drawing in corner brackets, its stock token icon as a badge
 * and a tiny monospace tag. It drifts slowly in its zone, turns a little in 3D, and a light sweep
 * passes over its dots. Pointer: tilts and ripples. Hover, focus or first tap: stops, grows and
 * the tag expands to the item and its cashback. Click, Enter or second tap: that checkout.
 * Reduced motion: static, still a link.
 */
export function FloatingObject({ itemId, at, rot, dx, dy, dur, delay, compact = false, kind, wide = false }: FloatPlacement) {
  const item = CATALOGUE.find((i) => i.id === itemId);
  const { rate, paused } = useDisplayRate(itemId);
  if (!item) return null;
  const drawn = kind ?? FLOAT_OBJECT[item.id];
  const company = item.stock.company;
  const long = `${item.name} · ${ratePercent(rate)} back in ${company} stock${paused ? " (boost paused)" : ""}`;
  const style = {
    ...at,
    "--rot": `${rot}deg`,
    "--dx": `${dx}px`,
    "--dy": `${dy}px`,
    "--dur": `${dur}s`,
    "--delay": `${delay}s`,
    "--turn-dur": `${Math.round(dur * 0.8)}s`,
  } as CSSProperties;
  return (
    <Link
      href={`/checkout/${item.id}`}
      className={`float${compact ? " float-compact" : ""}${wide ? " float-wide" : ""}`}
      style={style}
      data-tilt-root=""
      data-kind={drawn}
      aria-label={`${long}. Open checkout`}
    >
      <span className="float-drift">
        <span className="float-grow">
          <span className="float-shadow" aria-hidden />
          <span className="float-turn">
            <span className="float-frame">
              <i aria-hidden />
              <i aria-hidden />
              <i aria-hidden />
              <i aria-hidden />
              <BrandObject itemId={item.id} kind={drawn} variant="float" label={`${item.name} object`} />
              <span className="float-badge">
                <StockIcon itemId={item.id} size={compact ? 14 : 20} />
              </span>
            </span>
          </span>
          <span className="float-tag" aria-hidden>
            <span className="float-tag-short">
              {company.toUpperCase()} · {(rate * 100).toFixed(2)}%
              {/* Its own small line, so the tag stays as wide as before. */}
              {paused && <span className="float-tag-paused">BOOST PAUSED</span>}
            </span>
            <span className="float-tag-long">{long}</span>
          </span>
        </span>
      </span>
    </Link>
  );
}

/**
 * Where the objects float in the hero. Desktop (1024px and up): five, each in its own zone, placed
 * against the hero's content box (headline column on the left, phone frame on the right): two
 * above the headline, one between the headline and the phone frame, two below the buttons.
 * Phones: two small ones at the right edge, beside the short last lines of the headline and the
 * subline, the only space that is never under text. Checked by script at 360-1920px wide.
 */
const DESKTOP: FloatPlacement[] = [
  { itemId: "gta-6", at: { left: 0, top: -58, width: 172 }, rot: -8, dx: 12, dy: 8, dur: 22, delay: -3 },
  { itemId: "netflix", at: { left: 300, top: -60, width: 186 }, rot: 5, dx: -14, dy: 8, dur: 26, delay: -11 },
  { itemId: "apple", at: { right: 352, top: 196, width: 110 }, rot: -6, dx: 8, dy: -10, dur: 24, delay: -7 },
  { itemId: "amazon", at: { left: 0, top: 556, width: 120 }, rot: 6, dx: 14, dy: -6, dur: 28, delay: -15 },
  { itemId: "google-play", at: { left: 300, top: 566, width: 104 }, rot: -4, dx: -12, dy: -6, dur: 20, delay: -5 },
  // The sixth: a game controller, in the top band right of the TV, where there is room (1280px+).
  { itemId: "gta-6", kind: "controller", wide: true, at: { left: 548, top: -46, width: 132 }, rot: 7, dx: -10, dy: 8, dur: 25, delay: -13 },
];

export function HeroFloatsDesktop() {
  return (
    <div className="hero-floats hero-floats-desktop" role="group" aria-label="The cards">
      {DESKTOP.map((p) => (
        <FloatingObject key={`${p.itemId}-${p.kind ?? ""}`} {...p} />
      ))}
    </div>
  );
}

/** Tablets (720-1023px): the same two small objects, side by side in the empty band above the headline. */
export function HeroFloatsTablet() {
  return (
    <div className="hero-floats-tablet" role="group" aria-label="The cards">
      <FloatingObject itemId="gta-6" at={{ left: 0, top: -176, width: 92 }} rot={-8} dx={6} dy={5} dur={20} delay={-4} />
      <FloatingObject itemId="netflix" at={{ left: 130, top: -164, width: 88 }} rot={6} dx={-5} dy={5} dur={24} delay={-9} />
    </div>
  );
}

export function HeroFloatsPhone() {
  return (
    <div className="hero-floats-phone" role="group" aria-label="The cards">
      <FloatingObject itemId="gta-6" at={{ right: -11, top: 68, width: 64 }} rot={-8} dx={-3} dy={1} dur={18} delay={-4} compact />
      <FloatingObject itemId="netflix" at={{ right: -11, top: 158, width: 62 }} rot={6} dx={-3} dy={1} dur={22} delay={-9} compact />
    </div>
  );
}
