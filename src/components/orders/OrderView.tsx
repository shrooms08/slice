"use client";

import { use } from "react";
import { browser } from "react-dom";
import { findItem } from "@/lib/catalogue";
import { formatMoney, formatTokenAmount } from "@/lib/format";
import type { PublicOrder } from "@/lib/orders/types";
import { solscanTxUrl } from "@/lib/payment";
import { useCountUp } from "@/components/ui/motion";
import { appliedRatePercent, rateBreakdown } from "@/lib/rate-text";
import { Progress } from "@/components/ui/Progress";
import { tileBrand } from "@/components/shop/ShopTicket";
import { OrderTicketShell, useStubDrop } from "./OrderTicket";
import { OrderSkeleton } from "./OrderSkeleton";
import { RevealCode } from "./RevealCode";
import { useOrder } from "./useOrder";

/** Dollar amounts, keeping tiny test-mode values readable ("$0.001" rather than "$0.00"). */
function usd(value: number): string {
  if (value >= 0.01 || value === 0) return formatMoney(Math.round(value * 100) / 100, "USD", { cents: true });
  return `$${value.toLocaleString("en-US", { maximumSignificantDigits: 2 })}`;
}

/**
 * A counting value in the shape of its final text: the same decimals and prefix ("$"), padded
 * with figure spaces (digit-wide in tabular figures) to the same length, so the text keeps its
 * width while it counts and the words after it never jump to another line.
 */
function shaped(value: number, final: string): string {
  const prefix = final.match(/^[^\d]*/)?.[0] ?? "";
  const decimals = (final.split(".")[1] ?? "").replace(/\D.*$/, "").length;
  const text = prefix + value.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  return text.length < final.length ? text.padStart(final.length, "\u2007") : text;
}

export function OrderView({ id }: { id: string }) {
  // The wallet (for revealing the code) lives in the browser.
  use(browser("Order progress is loaded in the browser."));
  const state = useOrder(id);

  if (state.status === "loading") return <OrderSkeleton />;
  if (state.status === "error") return <p role="alert">{state.message}</p>;
  const order = state.order;

  if (order.status === "refund_due") {
    return (
      <section className="refund order-card" role="alert">
        <h2 className="ticket-title">We could not get your card</h2>
        <p className="mt-3 text-[15px] leading-[1.45]">
          You will be refunded the {usd(order.payment.usdCharged)} you paid. {order.refund?.reason}
        </p>
        <p className="mt-4 text-[13px] text-[var(--ink-3)]">
          Order {order.id}. Payment {order.signature.slice(0, 16)}…
        </p>
      </section>
    );
  }

  const waiting = order.status === "paid" || order.status === "card_ordered";
  return (
    <>
      <Progress step={waiting ? 1 : 3} />
      <div className="mt-[clamp(28px,4cqw,44px)]">
        <OrderTicket order={order} waiting={waiting} />
      </div>
    </>
  );
}

function OrderTicket({ order, waiting }: { order: PublicOrder; waiting: boolean }) {
  const item = findItem(order.item.id);
  const brand = item ? tileBrand(item) : order.item.name;
  const value = formatMoney(order.package.value, order.package.currency);
  const title = brand === order.item.name ? `${value} ${brand} card` : `${order.item.name} · ${value} ${brand} card`;
  const dropped = useStubDrop(!waiting);
  const code = waiting ? (
    <>
      <div className="order-progress-text">
        <span className="spinner" aria-hidden />
        <span>Getting your card</span>
      </div>
      <p className="code-note">This usually takes a few seconds. You can leave and come back to this page.</p>
    </>
  ) : order.card.hasRedemption ? (
    <RevealCode orderId={order.id} payer={order.payer} />
  ) : null;
  return (
    <OrderTicketShell
      itemId={order.item.id}
      label={`${brand} gift card`}
      title={title}
      status={waiting ? "Getting your card" : "Delivered"}
      testCard={order.testMode}
      code={code}
      cashback={
        <>
          <Cashback order={order} waiting={waiting} dropped={dropped} />
          <RateLine order={order} />
        </>
      }
      orderNo={order.id}
      dropped={dropped}
    />
  );
}

/** The rate this order earned, locked when it was quoted ("Rate: 3%, 1% Slice rate + 2% launch boost"). */
function RateLine({ order }: { order: PublicOrder }) {
  const breakdown = rateBreakdown(order.cashback.rate);
  return (
    <span className="cashback-note">
      Rate: <span className="tnum">{appliedRatePercent(order.cashback.rate)}</span>
      {breakdown ? `, ${breakdown}` : ""}
    </span>
  );
}

function Cashback({ order, waiting, dropped }: { order: PublicOrder; waiting: boolean; dropped: boolean }) {
  const item = findItem(order.item.id);
  const symbol = item?.stock.symbol ?? "";
  const cb = order.cashback;
  // The sent amount counts up from zero once the stub has dropped.
  const { value: k } = useCountUp(dropped ? 1 : 0, 800);
  const listPrice =
    order.testMode && cb.listPriceUsdValue != null ? (
      <span className="cashback-note">At the list price this cashback would be {usd(cb.listPriceUsdValue)}</span>
    ) : null;

  if (order.status === "cashback_sent" && cb.amountUi != null) {
    const finalAmount = formatTokenAmount(cb.amountUi);
    const finalUsd = usd(cb.usdValue ?? 0);
    const amount = k >= 1 ? finalAmount : shaped(cb.amountUi * k, finalAmount);
    const dollars = k >= 1 ? finalUsd : shaped((cb.usdValue ?? 0) * k, finalUsd);
    return (
      <>
        <span className="stub-value transition-opacity duration-(--dur-quick)" style={{ opacity: dropped ? 1 : 0 }}>
          Cashback:{" "}
          {/* Inline, so the sentence wraps as before. Counting values keep the final text's length
              (shaped), so the line breaks never move while it counts. */}
          <span className="accent tabular-nums">
            {amount} {symbol} ({dollars})
          </span>{" "}
          of {order.item.company} stock.
        </span>
        {cb.signature && (
          <a href={solscanTxUrl(cb.signature)} target="_blank" rel="noopener" className="stub-link">
            View on Solscan ↗
          </a>
        )}
        <span className="cashback-text">This stock is in your wallet. Hold it, send it or sell it.</span>
        {listPrice}
      </>
    );
  }
  if (order.status === "cashback_pending") {
    return (
      <>
        <span className="stub-value flex items-center gap-2.5 font-semibold">
          <span className="pulse-dot" aria-hidden />
          Cashback pending
        </span>
        <span className="cashback-text">
          {cb.pendingReason ?? "it will be sent shortly."}
          {cb.amountUi != null && (
            <>
              {" "}
              You will receive{" "}
              <span className="accent">
                {formatTokenAmount(cb.amountUi)} {symbol} ({usd(cb.usdValue ?? 0)})
              </span>
              .
            </>
          )}
        </span>
        {listPrice}
      </>
    );
  }
  if (order.status === "card_delivered") {
    return (
      <>
        <span className="stub-value flex items-center gap-2.5">
          <span className="pulse-dot" aria-hidden />
          Sending your {order.item.company} stock cashback...
        </span>
        {listPrice}
      </>
    );
  }
  // Still getting the card: the cashback follows it.
  return (
    <>
      <span className="stub-value">
        {appliedRatePercent(order.cashback.rate)} back in <span className="accent">{order.item.company}</span> stock
      </span>
      {!waiting && listPrice}
    </>
  );
}
