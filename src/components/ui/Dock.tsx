"use client";

import type { ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * The phone's bottom action bar. Rendered at the end of <body> through a portal, so a parent
 * with a filter or transform (tickets have a drop shadow filter) cannot trap the fixed bar.
 * Browser-only: use it inside client-only trees.
 */
export function Dock({ children }: { children: ReactNode }) {
  return createPortal(
    <div className="dock phone-only">
      <div className="dock-bar gap-2">{children}</div>
    </div>,
    document.body,
  );
}
