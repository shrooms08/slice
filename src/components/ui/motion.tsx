"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Fades up 14px on first intersection (260/320ms), staggered by `delay`. Reduced motion: visible. */
export function Reveal({ children, delay = 0, className = "" }: { children: ReactNode; delay?: number; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || prefersReducedMotion() || !("IntersectionObserver" in window)) {
      setSeen(true);
      return;
    }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        setSeen(true);
        io.disconnect();
      }
    }, { threshold: 0.15 });
    io.observe(el);
    const fallback = setTimeout(() => setSeen(true), 1600);
    return () => {
      io.disconnect();
      clearTimeout(fallback);
    };
  }, []);
  return (
    <div ref={ref} className={`reveal ${className}`} data-in={seen} style={{ "--delay": `${delay}ms` } as React.CSSProperties}>
      {children}
    </div>
  );
}

/**
 * Counts a number up from zero once it is on screen (easeOutCubic). Returns the value to show.
 * Reduced motion, or a value that changes later, shows the target directly.
 */
export function useCountUp(target: number, durationMs = 800): { value: number; ref: React.RefObject<HTMLElement | null> } {
  const ref = useRef<HTMLElement | null>(null);
  const [value, setValue] = useState(target);
  const done = useRef(false);
  useEffect(() => {
    if (done.current || prefersReducedMotion() || !Number.isFinite(target) || target === 0) {
      setValue(target);
      return;
    }
    const el = ref.current;
    let raf = 0;
    const run = () => {
      done.current = true;
      const t0 = performance.now();
      const tick = (t: number) => {
        const x = Math.min(1, Math.max(0, (t - t0) / durationMs));
        setValue(target * (1 - Math.pow(1 - x, 3)));
        if (x < 1) raf = requestAnimationFrame(tick);
      };
      setValue(0);
      raf = requestAnimationFrame(tick);
    };
    if (!el || !("IntersectionObserver" in window)) {
      run();
      return () => cancelAnimationFrame(raf);
    }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io.disconnect();
        run();
      }
    });
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [target, durationMs]);
  return { value, ref };
}

/**
 * Text whose box always has the size of its final text: the final text sits invisibly underneath
 * and the changing text on top, in one grid cell. A count-up never moves what is around it.
 */
export function StableText({ final, children, className = "" }: { final: ReactNode; children: ReactNode; className?: string }) {
  return (
    <span className={`stable-text ${className}`}>
      <span className="stable-text-final" aria-hidden>
        {final}
      </span>
      <span className="stable-text-live">{children}</span>
    </span>
  );
}

/**
 * Text that counts up from zero once on screen (easeOutCubic): `format` turns the animated number
 * into the final string's shape. Each frame writes straight into the text node React rendered
 * (no React render per frame), inside a box held at the final text's size (StableText), so
 * nothing around it moves. Reduced motion, or a value that changes later, shows the target.
 */
export function CountUp({ value, format, className, durationMs = 800 }: { value: number; format: (n: number) => string; className?: string; durationMs?: number }) {
  const hostRef = useRef<HTMLSpanElement>(null);
  const liveRef = useRef<HTMLSpanElement>(null);
  const formatRef = useRef(format);
  const done = useRef(false);
  useEffect(() => {
    formatRef.current = format;
  });
  useEffect(() => {
    const host = hostRef.current;
    const text = liveRef.current?.firstChild;
    if (!host || !(text instanceof Text)) return;
    // Same node React rendered: React still owns it, and the last write is the final text again.
    const show = (n: number) => {
      text.nodeValue = formatRef.current(n);
    };
    if (done.current || prefersReducedMotion() || !Number.isFinite(value) || value === 0) {
      show(value);
      return;
    }
    let raf = 0;
    const run = () => {
      done.current = true;
      const t0 = performance.now();
      show(0);
      const tick = (t: number) => {
        const x = Math.min(1, Math.max(0, (t - t0) / durationMs));
        show(x < 1 ? value * (1 - Math.pow(1 - x, 3)) : value);
        if (x < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    };
    if (!("IntersectionObserver" in window)) {
      run();
      return () => cancelAnimationFrame(raf);
    }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io.disconnect();
        run();
      }
    });
    io.observe(host);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
      show(value);
    };
  }, [value, durationMs]);
  const final = format(value);
  return (
    <span ref={hostRef} className={className}>
      <StableText final={final}>
        <span ref={liveRef}>{final}</span>
      </StableText>
    </span>
  );
}
