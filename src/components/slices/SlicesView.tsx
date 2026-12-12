import Link from "next/link";
import type { SliceOrderSummary } from "@/lib/api-types";
import { findItem } from "@/lib/catalogue";
import { formatMoney, formatMoneyPrecise, formatPercent, formatTokenAmount } from "@/lib/format";
import { headline, totals, type Holding } from "@/lib/slices";
import { CoinGeckoAttribution } from "@/components/CoinGeckoAttribution";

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

/** My Slices: total, one row per stock held with its headline, then the order history. */
export function SlicesView({ holdings, orders, orderHref = (id) => `/orders/${id}` }: Props) {
  const total = totals(holdings);
  return (
    <div className="slices flex flex-col gap-8">
      {holdings.length > 0 ? (
        <section className="flex flex-col gap-4">
          <div className="slices-total flex flex-col gap-1">
            <p className="text-sm text-foreground/60">Your slices are worth</p>
            <p className="text-3xl font-semibold">{formatMoneyPrecise(total.usd, "USD")}</p>
            <p className="text-sm text-foreground/60">
              {formatMoneyPrecise(total.eur, "EUR")} · 24h {formatPercent(total.change24hPct)}
            </p>
          </div>
          <ul className="flex flex-col gap-3">
            {holdings.map((h) => (
              <HoldingRow key={h.itemId} holding={h} />
            ))}
          </ul>
          <CoinGeckoAttribution />
        </section>
      ) : (
        <section className="slices-empty flex flex-col items-start gap-2 rounded-lg border border-foreground/15 p-4">
          <p>No slices yet. Buy something and get your first slice.</p>
          <Link href="/" className="underline">
            Go to the Shop
          </Link>
        </section>
      )}

      {orders.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">Your orders</h2>
          <ul className="flex flex-col gap-2">
            {orders.map((o) => (
              <li key={o.id}>
                <Link href={orderHref(o.id)} className="flex flex-col gap-0.5 rounded-md border border-foreground/15 p-3 hover:border-foreground/40">
                  <span className="font-semibold">
                    {o.itemName} · {formatMoney(o.package.value, o.package.currency)}
                    {o.testMode && <span className="ml-2 text-xs font-normal">TEST</span>}
                  </span>
                  <span className="text-sm text-foreground/60">
                    {new Date(o.createdAt).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })} ·{" "}
                    {STATUS_LABEL[o.status] ?? o.status}
                    {o.cashback.amountUi != null && ` · ${formatTokenAmount(o.cashback.amountUi)} ${o.cashback.symbol}`}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function HoldingRow({ holding: h }: { holding: Holding }) {
  const item = findItem(h.itemId);
  const line = item ? headline(item, h.value) : null;
  return (
    <li className="holding flex flex-col gap-1 rounded-md border border-foreground/15 p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="font-semibold">
          {h.company} · {formatTokenAmount(h.amount)} {h.symbol}
        </span>
        <span className="font-mono">{formatMoneyPrecise(h.value.usd, "USD")}</span>
      </div>
      <p className="text-sm text-foreground/60">
        {formatMoneyPrecise(h.value.eur, "EUR")} · 24h {formatPercent(h.change24hPct)}
      </p>
      {line && (
        <p className="slice-headline">
          {line.text}
          {line.basis && <span className="text-sm text-foreground/60"> ({line.basis})</span>}
        </p>
      )}
    </li>
  );
}

