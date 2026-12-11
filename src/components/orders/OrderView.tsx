"use client";

import { use } from "react";
import { browser } from "react-dom";
import { findItem } from "@/lib/catalogue";
import { formatMoney, formatTokenAmount } from "@/lib/format";
import type { PublicOrder } from "@/lib/orders/types";
import { solscanTxUrl } from "@/lib/payment";
import { RevealCode } from "./RevealCode";
import { useOrder } from "./useOrder";

/** Dollar amounts, keeping tiny test-mode values readable ("$0.001" rather than "$0.00"). */
function usd(value: number): string {
  if (value >= 0.01 || value === 0) return formatMoney(Math.round(value * 100) / 100, "USD", { cents: true });
  return `$${value.toLocaleString("en-US", { maximumSignificantDigits: 2 })}`;
}

export function OrderView({ id }: { id: string }) {
  // The wallet (for revealing the code) lives in the browser.
  use(browser("Order progress is loaded in the browser."));
  const state = useOrder(id);

  if (state.status === "loading") return <p className="text-foreground/60">Loading your order...</p>;
  if (state.status === "error") return <p role="alert">{state.message}</p>;
  const order = state.order;

  if (order.status === "refund_due") {
    return (
      <section className="refund flex flex-col gap-2 rounded-lg border border-foreground/30 p-4" role="alert">
        <h2 className="text-lg font-semibold">We could not get your card</h2>
        <p>
          You will be refunded the {usd(order.payment.usdCharged)} you paid. {order.refund?.reason}
        </p>
        <p className="text-sm text-foreground/60">Order {order.id}. Payment {order.signature.slice(0, 16)}…</p>
      </section>
    );
  }

  if (order.status === "paid" || order.status === "card_ordered") {
    return (
      <section className="flex flex-col gap-2">
        <p className="order-progress font-semibold">Getting your card</p>
        <p className="text-sm text-foreground/60">This usually takes a few seconds. You can leave and come back to this page.</p>
      </section>
    );
  }

  return <CardPanel order={order} />;
}

function CardPanel({ order }: { order: PublicOrder }) {
  const item = findItem(order.item.id);
  const symbol = item?.stock.symbol ?? "";
  const cb = order.cashback;
  return (
    <section className="card-panel flex flex-col gap-4 rounded-lg border border-foreground/20 p-5">
      {order.testMode && <p className="test-card font-semibold">TEST CARD, not redeemable</p>}
      <div className="flex flex-col gap-1">
        <h2 className="text-xl font-semibold">{order.item.name}</h2>
        <p className="text-foreground/60">
          {order.item.cardLabel}: {formatMoney(order.package.value, order.package.currency)}
        </p>
      </div>

      {order.card.hasRedemption && <RevealCode orderId={order.id} payer={order.payer} />}

      <div className="cashback flex flex-col gap-1">
        {order.status === "cashback_sent" && cb.amountUi != null && (
          <p>
            Cashback: {formatTokenAmount(cb.amountUi)} {symbol} ({usd(cb.usdValue ?? 0)}) of {order.item.company} stock.{" "}
            {cb.signature && (
              <a href={solscanTxUrl(cb.signature)} target="_blank" rel="noopener" className="underline">
                View on Solscan
              </a>
            )}
          </p>
        )}
        {order.status === "cashback_pending" && (
          <p>
            Cashback pending: {cb.pendingReason ?? "it will be sent shortly."}
            {cb.amountUi != null && ` You will receive ${formatTokenAmount(cb.amountUi)} ${symbol} (${usd(cb.usdValue ?? 0)}).`}
          </p>
        )}
        {order.status === "card_delivered" && <p>Sending your {order.item.company} stock cashback...</p>}
        {order.testMode && cb.listPriceUsdValue != null && (
          <p className="text-sm text-foreground/60">At the list price this cashback would be {usd(cb.listPriceUsdValue)}</p>
        )}
      </div>
    </section>
  );
}
