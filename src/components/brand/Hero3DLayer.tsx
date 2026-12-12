"use client";

import { useEffect, useRef } from "react";

/**
 * NEXT_PUBLIC_HERO_3D: "true" turns the 3D models on for capable desktops. Default (unset or
 * anything else): off. Side by side, the 3D models were not clearly better looking than the
 * dotted SVG objects, so the dotted objects stay the default. When off, the 3D chunk (three.js)
 * is never requested.
 */
const ENABLED = process.env.NEXT_PUBLIC_HERO_3D === "true";
/** Remembered when a device was too slow, so it stays on the dotted objects. */
const DOWNGRADED_KEY = "slice-hero3d-off";

function webglAvailable(): boolean {
  try {
    const c = document.createElement("canvas");
    return Boolean(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

function capable(): boolean {
  if (!window.matchMedia("(min-width: 1024px)").matches) return false;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (conn?.saveData) return false;
  try {
    if (localStorage.getItem(DOWNGRADED_KEY)) return false;
  } catch {}
  return webglAvailable();
}

const afterLoad = () =>
  document.readyState === "complete" ? Promise.resolve() : new Promise<void>((r) => window.addEventListener("load", () => r(), { once: true }));

/** Waits for the logo intro (if one is playing) to finish. */
const afterIntro = () =>
  new Promise<void>((resolve) => {
    const html = document.documentElement;
    if (html.dataset.intro !== "play") return resolve();
    const mo = new MutationObserver(() => {
      if (html.dataset.intro !== "play") {
        mo.disconnect();
        resolve();
      }
    });
    mo.observe(html, { attributes: true, attributeFilter: ["data-intro"] });
  });

const idle = () =>
  new Promise<void>((r) => ("requestIdleCallback" in window ? window.requestIdleCallback(() => r(), { timeout: 1500 }) : setTimeout(r, 300)));

/**
 * The hero's 3D layer: one canvas behind the floating objects' HTML (brackets, badge, tag and link
 * stay HTML). The dotted SVG objects show first; on capable desktops three.js is loaded after first
 * paint and after the intro, and the models crossfade in once ready. Otherwise nothing loads.
 */
export function Hero3DLayer() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!ENABLED) return;
    const canvas = ref.current;
    const section = canvas?.closest<HTMLElement>(".shop-hero");
    if (!canvas || !section) return;
    let cancelled = false;
    let stop: (() => void) | undefined;
    (async () => {
      await afterLoad();
      await afterIntro();
      await idle();
      if (cancelled || !capable()) return;
      const { startHero3D } = await import("./hero3d/scene");
      if (cancelled) return;
      stop = startHero3D({
        canvas,
        section,
        // Matte graphite: the halftone shading was tried and read as blurred dots at this size.
        look: "matte",
        onReady: () => {
          section.dataset.hero3d = "on";
        },
        onDowngrade: () => {
          section.dataset.hero3d = "off";
          try {
            localStorage.setItem(DOWNGRADED_KEY, "1");
          } catch {}
        },
      });
    })();
    return () => {
      cancelled = true;
      stop?.();
    };
  }, []);

  if (!ENABLED) return null;
  return <canvas ref={ref} className="hero-3d-canvas" aria-hidden />;
}
