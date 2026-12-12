"use client";

import { useEffect, useRef } from "react";
import { CLIP_ABOVE, CLIP_BELOW, LOGO_CUT, LOGO_UNCUT, LOGO_VIEWBOX } from "@/lib/logo-paths";

/**
 * Runs in <head> before the first paint. Plays the intro once per browser session, never under
 * reduced motion: it marks <html data-intro="play">, which is what makes the overlay visible.
 * The flag is set at once, so a reload in the same session never flashes the overlay.
 */
export const INTRO_SCRIPT = `(function(){try{if(sessionStorage.getItem("slice-intro")||matchMedia("(prefers-reduced-motion: reduce)").matches)return;sessionStorage.setItem("slice-intro","1");document.documentElement.setAttribute("data-intro","play");window.__sliceIntroT=performance.now()}catch(e){}})()`;

const D = 1000; // the logo's own animation (CSS, from the first frame)
const FLY = 400; // flight into the nav logo
const FALLBACK = 1900; // CSS clears the overlay by itself here if JavaScript never runs

/**
 * The logo intro overlay. Server-rendered at the top of <body> and hidden unless <html> has
 * data-intro="play", so it covers the page from the first painted frame. CSS animates the logo
 * (uncut fades up, the cut line draws, the pieces shift and settle) from the first frame; once
 * hydrated, this component flies the logo into its place in the nav and fades the backdrop,
 * about 1.4s in total. Without JavaScript, a CSS animation still clears the overlay.
 */
export function IntroOverlay() {
  const rootRef = useRef<HTMLDivElement>(null);
  const bgRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const html = document.documentElement;
    const root = rootRef.current, bg = bgRef.current, svg = svgRef.current;
    if (html.dataset.intro !== "play" || !root || !bg || !svg) return;
    const t0 = (window as Window & { __sliceIntroT?: number }).__sliceIntroT ?? 0;
    const done = () => {
      html.dataset.intro = "done";
    };
    const elapsed = performance.now() - t0;
    // Hydrated after the CSS fallback has started: let it finish, then just tidy up.
    if (elapsed >= FALLBACK) {
      const t = setTimeout(done, 400);
      return () => clearTimeout(t);
    }
    const anims: Animation[] = [];
    let end = 0;
    const start = setTimeout(() => {
      root.style.animation = "none"; // this component now clears the overlay
      const target = document.querySelector("[data-slice-logo]");
      const a = svg.getBoundingClientRect();
      const b = target?.getBoundingClientRect();
      if (b && a.width && b.width) {
        anims.push(
          svg.animate(
            [{ transform: "translate(0px,0px) scale(1)" }, { transform: `translate(${b.left - a.left}px,${b.top - a.top}px) scale(${b.width / a.width})` }],
            { duration: FLY, easing: "cubic-bezier(.6,0,.2,1)", fill: "both" },
          ),
        );
      }
      anims.push(bg.animate([{ opacity: 1 }, { opacity: 0 }], { delay: 80, duration: 320, easing: "ease-out", fill: "both" }));
      anims.push(svg.animate([{ opacity: 1 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }], { duration: FLY + 20, fill: "both" }));
      end = window.setTimeout(done, FLY + 40);
    }, Math.max(0, D - elapsed));
    return () => {
      clearTimeout(start);
      clearTimeout(end);
      anims.forEach((x) => x.cancel());
    };
  }, []);

  return (
    <div ref={rootRef} className="intro" aria-hidden>
      <div ref={bgRef} className="intro-bg grain" />
      <svg ref={svgRef} viewBox={LOGO_VIEWBOX} className="intro-logo">
        <defs>
          <clipPath id="intro-above">
            <path d={CLIP_ABOVE} />
          </clipPath>
          <clipPath id="intro-below">
            <path d={CLIP_BELOW} />
          </clipPath>
        </defs>
        <g className="intro-uncut">
          <path fill="currentColor" d={LOGO_UNCUT} />
        </g>
        <g className="intro-cut">
          <g className="intro-top" clipPath="url(#intro-above)">
            <path fill="currentColor" d={LOGO_CUT} />
          </g>
          <g className="intro-bot" clipPath="url(#intro-below)">
            <path fill="currentColor" d={LOGO_CUT} />
          </g>
        </g>
        <line className="intro-line" x1="66" y1="-3.9" x2="226" y2="134.7" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" pathLength={1} />
      </svg>
    </div>
  );
}
