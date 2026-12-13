"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import type { SliceOrderSummary } from "@/lib/api-types";
import { findItem } from "@/lib/catalogue";
import { formatMoney, formatMoneyPrecise, formatTokenAmount } from "@/lib/format";
import { headline, totals, type Holding } from "@/lib/slices";
import { CoinGeckoAttribution } from "@/components/CoinGeckoAttribution";
import { BrandObject } from "@/components/brand/BrandObject";
import { objectLabel } from "@/components/shop/ShopTicket";
import { jupiterSellUrl } from "@/lib/jupiter-link";
import { StockIcon } from "@/components/ui/TokenIcon";
import { change24h } from "@/components/checkout/PayWithList";
import { CountUp, Reveal } from "@/components/ui/motion";
import { TopoArt } from "@/components/ui/TopoArt";
import { LEGACY_CASHBACK_RATE, ratePercent } from "@/lib/catalogue";

const STATUS_LABEL: Record<string, string> = {
  paid: "Paid, getting your card",
  card_ordered: "Getting your card",
  card_delivered: "Card delivered",
  cashback_sent: "Card delivered, cashback sent",
  cashback_pending: "Card delivered, cashback pending",
  refund_due: "Refund due",
};

type Props = {
  holdings: Holding[];
  orders: SliceOrderSummary[];
  /** Where an order links to (the demo points at its own sample order). */
  orderHref?: (id: string) => string;
};

/** The dark panel every My Slices state sits in. */
export function SlicesPanel({ children }: { children: React.ReactNode }) {
  return (
    <section className="slices-panel panel panel-dark panel-first grain">
      <TopoArt panel="slices" />
      <div className="inner">{children}</div>
    </section>
  );
}

/** My Slices: total, one stub per stock held with its headline, then the order history. */
export function SlicesView({ holdings, orders, orderHref = (id) => `/orders/${id}` }: Props) {
  return (
    <>
      <SlicesPanel>
        {holdings.length > 0 ? <SlicesSummary holdings={holdings} /> : <SlicesEmpty />}
      </SlicesPanel>
      {orders.length > 0 && <OrderHistory orders={orders} orderHref={orderHref} />}
    </>
  );
}

/** Total value, 24h change, the stub grid and the price credit. */
export function SlicesSummary({ holdings, sample = false }: { holdings: Holding[]; sample?: boolean }) {
  const total = totals(holdings);
  return (
    <div className="slices">
      <SlicesTotal usd={total.usd} eur={total.eur} change24hPct={total.change24hPct} />
      <ul className="stub-grid">
        {holdings.map((h, i) => (
          <li key={h.itemId}>
            <Reveal delay={i * 60} className="h-full">
              <HoldingStub holding={h} sample={sample} />
            </Reveal>
          </li>
        ))}
      </ul>
      <CoinGeckoAttribution />
    </div>
  );
}

export function SlicesTotal({ usd, eur, change24hPct }: { usd: number; eur: number; change24hPct: number | null }) {
  return (
    <div className="slices-total">
      <p className="total-caption">Your slices are worth</p>
      {/* Long totals shrink to fit the panel: --chars sizes the type by its digit count. */}
      <p className="t-total fit-total" style={{ "--chars": formatMoneyPrecise(usd, "USD").length } as React.CSSProperties}>
        <CountUp value={usd} format={(n) => formatMoneyPrecise(n, "USD")} />
      </p>
      <p className="total-change">
        {formatMoneyPrecise(eur, "EUR")} · 24h {change24h(change24hPct)}
      </p>
    </div>
  );
}

function SlicesEmpty() {
  return (
    <div className="slices-empty">
      <div className="slices-total">
        <p className="total-caption">Your slices are worth</p>
        <p className="t-total">{formatMoneyPrecise(0, "USD")}</p>
      </div>
      <p className="t-h2 mt-9">
        No slices yet.
        <br />
        <span className="muted-dark">Buy something and get your first slice.</span>
      </p>
      <Link href="/" className="btn btn-primary mt-7 w-max px-[38px]">
        Shop
      </Link>
      <div className="stub-grid" aria-hidden>
        <div className="stub-ghost" />
      </div>
      <div className="mt-10">
        <CoinGeckoAttribution />
      </div>
    </div>
  );
}

function HoldingStub({ holding: h, sample }: { holding: Holding; sample: boolean }) {
  const item = findItem(h.itemId);
  const line = item ? headline(item, h.value) : null;
  return (
    <div className="holding stub-card" data-tilt-root="">
      <span className="tear" aria-hidden />
      <div className="flex items-center justify-between gap-3">
        <span className="flex min-w-0 items-center gap-2.5">
          {item && <BrandObject itemId={item.id} label={objectLabel(item)} href={`/checkout/${item.id}`} variant="icon" />}
          <span className="stub-company">{h.company}</span>
        </span>
        <span className="stub-amount">{formatMoneyPrecise(h.value.usd, "USD")}</span>
      </div>
      {line && (
        <p className="slice-headline">
          {line.text}
          {line.basis && <span className="slice-basis"> ({line.basis})</span>}
        </p>
      )}
      {/* Sell on Jupiter: the stock as input, USDC as output. Demo: shown, but disabled. */}
      {sample ? (
        <span className="flex items-center gap-2.5">
          <span className="stub-link stub-link-disabled" aria-disabled="true">
            Sell
          </span>
          <span className="sample-label sample-label-xs">SAMPLE DATA</span>
        </span>
      ) : (
        item && (
          <a href={jupiterSellUrl(item.stock.solanaMint)} target="_blank" rel="noopener noreferrer" className="stub-link">
            Sell ↗
          </a>
        )
      )}
      <div className="flex items-center gap-3">
        <StockIcon itemId={h.itemId} size={18} />
        <span className="stub-meta">
          {[h.symbol, `${formatTokenAmount(h.amount)} sh`, formatMoneyPrecise(h.value.eur, "EUR"), change24h(h.change24hPct)].map((part, i) => (
            <Fragment key={i}>
              {i > 0 && " · "}
              <span className="whitespace-nowrap">{part}</span>
            </Fragment>
          ))}
        </span>
        <span className="barcode barcode-xs" aria-hidden />
      </div>
    </div>
  );
}

/** Order history: one light panel row that opens into the list. */
export function OrderHistory({ orders, orderHref, onOrder, sample = false }: { orders: SliceOrderSummary[]; orderHref?: (id: string) => string; onOrder?: (id: string) => void; sample?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="history panel panel-light grain">
      <div className="inner">
        <button type="button" className="history-toggle" aria-expanded={open} aria-controls="order-history" onClick={() => setOpen((o) => !o)}>
          <h2 className="history-title">History</h2>
          <span className="history-count">
            {orders.length} {orders.length === 1 ? "order" : "orders"}
          </span>
          {sample && <span className="sample-label sample-label-xs">SAMPLE DATA</span>}
          <span className="flex-1" />
          <span className="history-chevron" aria-hidden>
            ⌄
          </span>
        </button>
        <ul id="order-history" className="history-list" hidden={!open}>
          {orders.map((o) => (
            <li key={o.id}>
              {onOrder ? (
                <button type="button" className="history-row w-full text-left" onClick={() => onOrder(o.id)}>
                  <HistoryRow order={o} />
                </button>
              ) : (
                <Link href={(orderHref ?? ((id) => `/orders/${id}`))(o.id)} className="history-row">
                  <HistoryRow order={o} />
                </Link>
              )}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function HistoryRow({ order: o }: { order: SliceOrderSummary }) {
  return (
    <>
      <span className="flex min-w-0 flex-[1_1_200px] flex-col gap-[3px]">
        <span className="history-item">
          {o.itemName} · {formatMoney(o.package.value, o.package.currency)}
          {o.testMode && <span className="tag ml-2">TEST</span>}
        </span>
        <span className="history-meta">
          {new Date(o.createdAt).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })} · {STATUS_LABEL[o.status] ?? o.status} ·{" "}
          <span className="tnum">{ratePercent(o.cashback.rate ?? LEGACY_CASHBACK_RATE)} back</span>
        </span>
      </span>
      {o.cashback.amountUi != null && (
        <span className="history-slice">
          {formatTokenAmount(o.cashback.amountUi)} {o.cashback.symbol}
        </span>
      )}
    </>
  );
}
