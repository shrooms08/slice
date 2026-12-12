"use client";

import { useEffect, useState, type ReactNode } from "react";
import { prefersReducedMotion } from "@/components/ui/motion";
import { ProductThumb } from "@/components/ui/Ticket";
import { StockIcon } from "@/components/ui/TokenIcon";

/** Drops the stub 500ms after the card shows as delivered (reduced motion: already dropped). */
export function useStubDrop(delivered: boolean): boolean {
  const [dropped, setDropped] = useState(false);
  useEffect(() => {
    if (!delivered) return;
    const t = setTimeout(() => setDropped(true), prefersReducedMotion() ? 0 : 500);
    return () => clearTimeout(t);
  }, [delivered]);
  return dropped;
}

type Props = {
  itemId: string;
  /** Accessible name of the object, e.g. "Xbox gift card". */
  label: string;
  title: string;
  status: string;
  testCard?: boolean;
  /** Everything under the "Code" caption; null hides the code section. */
  code: ReactNode;
  /** The cashback lines under the stub's "Slice" label. */
  cashback: ReactNode;
  orderNo: string;
  dropped: boolean;
};

/** The order ticket: card and code on paper, the slice and order number on the stub that drops. */
export function OrderTicketShell({ itemId, label, title, status, testCard, code, cashback, orderNo, dropped }: Props) {
  return (
    <div className="ticket ticket-order card-panel" data-tilt-root="">
      <div className="ticket-main">
        <div className="flex items-center gap-[clamp(12px,4cqw,18px)]">
          <ProductThumb itemId={itemId} label={label} href={`/checkout/${itemId}`} />
          <div className="min-w-0 flex-1">
            <h2 className="ticket-title">{title}</h2>
            <div className="ticket-sub">{status}</div>
          </div>
        </div>
        {testCard && <p className="test-card test-card-label mt-4">TEST CARD, not redeemable</p>}
        {code != null && (
          <div className="code-section">
            <span className="code-caption">Code</span>
            {code}
          </div>
        )}
      </div>
      <div className="stub-drop" data-dropped={dropped}>
        <div className="ticket-stub">
          <span className="tear" aria-hidden />
          <div className="flex min-w-0 flex-1 flex-wrap items-end gap-x-[clamp(20px,7cqw,44px)] gap-y-[18px]">
            <div className="cashback flex min-w-0 flex-[1_1_240px] flex-col gap-1.5">
              <span className="stub-label">Slice</span>
              <div className="flex items-start gap-2">
                <span className="stub-icon">
                  <StockIcon itemId={itemId} size={18} />
                </span>
                <div className="flex min-w-0 flex-col gap-1.5">{cashback}</div>
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="stub-label">Order no.</span>
              <span className="stub-value break-all">{orderNo}</span>
            </div>
          </div>
          <span className="barcode" aria-hidden />
        </div>
      </div>
    </div>
  );
}
