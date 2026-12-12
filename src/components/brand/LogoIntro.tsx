"use client";

import { use, useCallback, useEffect, useId, useRef, useState } from "react";
import { browser } from "react-dom";
import { CLIP_ABOVE, CLIP_BELOW, LOGO_CUT, LOGO_UNCUT, LOGO_VIEWBOX } from "@/lib/logo-paths";

/**
 * The logo intro (design spec, motion 1).
 * - overlay: once per browser session (sessionStorage "slice-intro"), never blocks interaction
 *   (pointer-events none), then flies into the nav logo while the backdrop fades.
 * - stage: for /logo-intro, plays centred on a dark panel with a Replay button.
 * prefers-reduced-motion: no overlay at all; the stage shows the end state.
 * 0–260ms uncut "slice" fades up 6px; 240–620ms a 1.1px line draws along the cut; 640–760ms
 * uncut → cut logo, the pieces shift apart along the cut and settle by 1000ms; 1000–1400ms flight.
 */
export function LogoIntro({ mode }: { mode: "overlay" | "stage" }) {
  // Session storage and motion preferences live in the browser: render there only.
  use(browser("The logo intro plays in the browser."));
  const stage = mode === "stage";
  const uid = useId().replace(/:/g, "");
  // Overlay: play once per session, never under reduced motion.
  const [show, setShow] = useState(() => {
    if (stage) return true;
    let played = false;
    try {
      played = Boolean(sessionStorage.getItem("slice-intro"));
    } catch {}
    return !played && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });
  const bgRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const uncutRef = useRef<SVGGElement>(null);
  const cutRef = useRef<SVGGElement>(null);
  const topRef = useRef<SVGGElement>(null);
  const botRef = useRef<SVGGElement>(null);
  const lineRef = useRef<SVGLineElement>(null);
  const anims = useRef<Animation[]>([]);

  const play = useCallback(() => {
    anims.current.forEach((a) => a.cancel());
    anims.current = [];
    const u = uncutRef.current, c = cutRef.current, top = topRef.current, bot = botRef.current;
    const line = lineRef.current, svg = svgRef.current, bg = bgRef.current;
    if (!u || !c || !top || !bot || !line || !svg || !bg) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced || !u.animate) {
      u.style.opacity = "0";
      c.style.opacity = "1";
      line.style.opacity = "0";
      return;
    }
    const A = (el: Element, kf: Keyframe[], o: KeyframeAnimationOptions) => {
      const a = el.animate(kf, { fill: "both", ...o });
      anims.current.push(a);
      return a;
    };
    const D = 1000;
    A(u, [{ opacity: 0, transform: "translateY(6px)", offset: 0 }, { opacity: 1, transform: "translateY(0px)", offset: 0.26 }, { opacity: 1, offset: 0.64 }, { opacity: 0, offset: 0.76 }, { opacity: 0, offset: 1 }], { duration: D, easing: "ease-out" });
    A(c, [{ opacity: 0, offset: 0 }, { opacity: 0, offset: 0.64 }, { opacity: 1, offset: 0.76 }, { opacity: 1, offset: 1 }], { duration: D });
    A(line, [{ strokeDashoffset: 1, opacity: 1, offset: 0 }, { strokeDashoffset: 1, offset: 0.24 }, { strokeDashoffset: 0, offset: 0.62 }, { strokeDashoffset: 0, opacity: 1, offset: 0.8 }, { strokeDashoffset: 0, opacity: 0, offset: 1 }], { duration: D, easing: "cubic-bezier(.6,0,.3,1)" });
    A(top, [{ transform: "translate(0px,0px)", offset: 0 }, { transform: "translate(0px,0px)", offset: 0.64 }, { transform: "translate(4.5px,3.9px)", offset: 0.76 }, { transform: "translate(0px,0px)", offset: 1 }], { duration: D, easing: "ease-in-out" });
    A(bot, [{ transform: "translate(0px,0px)", offset: 0 }, { transform: "translate(0px,0px)", offset: 0.64 }, { transform: "translate(-1.5px,-1.3px)", offset: 0.76 }, { transform: "translate(0px,0px)", offset: 1 }], { duration: D, easing: "ease-in-out" });
    if (stage) return;
    const target = document.querySelector("[data-slice-logo]");
    if (target) {
      const a = svg.getBoundingClientRect();
      const b = target.getBoundingClientRect();
      if (a.width && b.width) {
        A(svg, [{ transform: "translate(0px,0px) scale(1)" }, { transform: `translate(${b.left - a.left}px,${b.top - a.top}px) scale(${b.width / a.width})` }], { delay: D, duration: 400, easing: "cubic-bezier(.6,0,.2,1)" });
      }
    }
    A(bg, [{ opacity: 1 }, { opacity: 0 }], { delay: D + 80, duration: 320, easing: "ease-out" });
    A(svg, [{ opacity: 1 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }], { delay: D, duration: 420 });
    const t = setTimeout(() => setShow(false), D + 440);
    return () => clearTimeout(t);
  }, [stage]);

  // Mark the session once the overlay starts, so it never plays again in this session.
  useEffect(() => {
    if (stage || !show) return;
    try {
      sessionStorage.setItem("slice-intro", "1");
    } catch {}
  }, [stage, show]);

  useEffect(() => {
    if (!show) return;
    const cleanup = play();
    return () => {
      cleanup?.();
      anims.current.forEach((a) => a.cancel());
    };
  }, [show, play]);

  if (!show) return null;
  return (
    <div
      className={stage ? "logo-intro-stage" : "logo-intro-overlay"}
      style={{
        position: stage ? "relative" : "fixed",
        inset: 0,
        zIndex: 200,
        pointerEvents: "none",
        display: "grid",
        placeItems: "center",
        minHeight: stage ? "calc(100dvh - 120px)" : 0,
      }}
      aria-hidden={!stage}
    >
      <div
        ref={bgRef}
        className="grain"
        style={{
          position: "absolute",
          inset: 0,
          borderRadius: stage ? "clamp(26px,3cqw,40px)" : 0,
          overflow: "hidden",
          background: "linear-gradient(180deg,#17171A 0%,#0F0F11 100%)",
          boxShadow: "inset 0 1px 0 rgba(255,255,255,.05)",
        }}
      />
      <svg
        ref={svgRef}
        viewBox={LOGO_VIEWBOX}
        role="img"
        aria-label="slice"
        style={{ position: "relative", display: "block", width: "min(440px,62vw)", height: "auto", overflow: "visible", color: "#ECEBE7", transformOrigin: "0 0" }}
      >
        <defs>
          <clipPath id={`above-${uid}`}>
            <path d={CLIP_ABOVE} />
          </clipPath>
          <clipPath id={`below-${uid}`}>
            <path d={CLIP_BELOW} />
          </clipPath>
        </defs>
        <g ref={uncutRef} style={{ opacity: 0 }}>
          <path fill="currentColor" d={LOGO_UNCUT} />
        </g>
        <g ref={cutRef} style={{ opacity: 0 }}>
          <g ref={topRef} clipPath={`url(#above-${uid})`}>
            <path fill="currentColor" d={LOGO_CUT} />
          </g>
          <g ref={botRef} clipPath={`url(#below-${uid})`}>
            <path fill="currentColor" d={LOGO_CUT} />
          </g>
        </g>
        <line ref={lineRef} x1="66" y1="-3.9" x2="226" y2="134.7" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" pathLength={1} strokeDasharray="1" strokeDashoffset="1" />
      </svg>
      {stage && (
        <button
          type="button"
          onClick={() => play()}
          className="logo-replay"
          style={{
            position: "absolute",
            bottom: 48,
            left: "50%",
            transform: "translateX(-50%)",
            pointerEvents: "auto",
            height: 44,
            padding: "0 20px",
            borderRadius: 999,
            border: "1px solid rgba(236,235,231,.18)",
            background: "rgba(236,235,231,.06)",
            color: "#C9C9CE",
            fontSize: 14,
            fontWeight: 500,
            cursor: "pointer",
          }}
        >
          Replay
        </button>
      )}
    </div>
  );
}
