"use client";

import { useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useDockHeight } from "./useDockHeight";

/**
 * The phone's bottom action bar. Rendered at the end of <body> through a portal, so no parent
 * with a filter, transform or isolation (panels isolate for their grain) can trap the fixed bar.
 * Browser-only: use it inside client-only trees.
 */
export function Dock({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useDockHeight(ref);
  return createPortal(
    <div ref={ref} className="dock phone-only">
      <div className="dock-bar gap-2">{children}</div>
    </div>,
    document.body,
  );
}
