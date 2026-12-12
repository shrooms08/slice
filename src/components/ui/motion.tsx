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

/** Text that counts up: `format` turns the animated number into the final string's shape. */
export function CountUp({ value, format, className, durationMs = 800 }: { value: number; format: (n: number) => string; className?: string; durationMs?: number }) {
  const { value: shown, ref } = useCountUp(value, durationMs);
  return (
    <span ref={ref as React.RefObject<HTMLSpanElement>} className={className}>
      {format(shown)}
    </span>
  );
}
