"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { CASHBACK_RATE, CATALOGUE, type CatalogueItem } from "@/lib/catalogue";
import { formatMoney } from "@/lib/format";
import { BrandObject } from "@/components/brand/BrandObject";
import { objectLabel } from "./ShopTicket";

function priceLine(item: CatalogueItem): string {
  const { packages, currency } = item.bitrefill;
  if (item.displayPrice != null) return formatMoney(item.displayPrice, currency, { cents: !Number.isInteger(item.displayPrice) });
  return `From ${formatMoney(Math.min(...packages), currency)}`;
}

/**
 * A row of the five objects with names and prices. Drag (mouse) or swipe to scroll; snaps on
 * phones. Each card lifts on hover, tap or focus and slides its stub out to show the cashback.
 */
export function ObjectRow() {
  const scroller = useRef<HTMLUListElement>(null);

  // Mouse drag to scroll. Touch and trackpads scroll natively.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let startX = 0;
    let startLeft = 0;
    let dragging = false;
    let moved = false;
    const down = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || e.button !== 0) return;
      dragging = true;
      moved = false;
      startX = e.clientX;
      startLeft = el.scrollLeft;
    };
    const move = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      if (Math.abs(dx) > 5 && !moved) {
        moved = true;
        el.dataset.dragging = "true";
      }
      if (moved) el.scrollLeft = startLeft - dx;
    };
    const up = () => {
      dragging = false;
      requestAnimationFrame(() => delete el.dataset.dragging);
    };
    // A drag is not a click: keep the card's link from opening.
    const click = (e: MouseEvent) => {
      if (moved) {
        e.preventDefault();
        e.stopPropagation();
        moved = false;
      }
    };
    el.addEventListener("pointerdown", down);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    el.addEventListener("click", click, true);
    return () => {
      el.removeEventListener("pointerdown", down);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      el.removeEventListener("click", click, true);
    };
  }, []);

  return (
    <section className="object-row panel panel-dark grain" aria-label="The cards">
      <ul ref={scroller} className="object-scroller">
        {CATALOGUE.map((item) => (
          <li key={item.id} className="object-item">
            <Link href={`/checkout/${item.id}`} className="object-card ticket" data-tilt-root="" data-slide="" draggable={false}>
              <div className="ticket-main object-main">
                <BrandObject itemId={item.id} label={objectLabel(item)} />
                <div className="mt-4 flex items-baseline justify-between gap-3">
                  <span className="object-name">{item.name}</span>
                  <span className="object-price">{priceLine(item)}</span>
                </div>
              </div>
              <div className="ticket-stub object-stub">
                <span className="tear" aria-hidden />
                <span className="stub-value">
                  <span className="accent">{Math.round(CASHBACK_RATE * 100)}% back</span> in {item.stock.company} stock
                </span>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
