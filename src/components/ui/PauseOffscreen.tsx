"use client";

import { useEffect, useRef } from "react";

/**
 * Pauses the CSS animations inside its parent element while that element is off screen (it sets
 * data-offscreen on the parent; see globals.css). Renders nothing visible.
 */
export function PauseOffscreen() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const host = ref.current?.parentElement;
    if (!host || !("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver(([e]) => {
      host.dataset.offscreen = e.isIntersecting ? "false" : "true";
    });
    io.observe(host);
    return () => {
      io.disconnect();
      delete host.dataset.offscreen;
    };
  }, []);
  return <span ref={ref} hidden />;
}

/** While the tab is hidden, every CSS animation pauses where it is (html[data-hidden]). */
export function PauseWhenHidden() {
  useEffect(() => {
    const html = document.documentElement;
    const sync = () => html.toggleAttribute("data-hidden", document.visibilityState === "hidden");
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);
  return null;
}
