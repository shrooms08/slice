"use client";

import { useRef, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useDockHeight } from "./useDockHeight";

const PHONE = "(max-width: 719.98px)";
const subscribe = (cb: () => void) => {
  const mq = window.matchMedia(PHONE);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
};

/**
 * A block that is the fixed bottom bar on phones and sits in the layout on wider screens. On
 * phones it renders at the end of <body> through a portal, so it is never inside a panel's
 * stacking context (panels isolate for their grain): a later panel such as the footer could
 * otherwise paint over it. Browser-only: use it inside client-only trees.
 */
export function DockSlot({ children }: { children: ReactNode }) {
  const phone = useSyncExternalStore(subscribe, () => window.matchMedia(PHONE).matches, () => false);
  const ref = useRef<HTMLDivElement>(null);
  useDockHeight(ref);
  const dock = (
    <div ref={ref} className="dock">
      {children}
    </div>
  );
  return phone ? createPortal(dock, document.body) : dock;
}
