"use client";

import { ratePercent, type CatalogueItem } from "@/lib/catalogue";
import { useDisplayRate } from "@/components/ui/poolStatus";
import { formatMoney } from "@/lib/format";
import { cashbackValue } from "@/lib/pricing";
import { CountUp } from "@/components/ui/motion";
import { StockIcon } from "@/components/ui/TokenIcon";
import { StubField, Ticket, TicketPrice } from "@/components/ui/Ticket";

/** The card's brand. GTA 6 and Xbox credit sell an Xbox card, so their card brand is Xbox. */
export function tileBrand(item: CatalogueItem): string {
  if (item.id === "gta-6") return "Xbox";
  return item.slice.kind === "card" ? item.slice.brand : item.name;
}

/** Accessible name for an item's object, e.g. "Xbox gift card". */
export function objectLabel(item: CatalogueItem): string {
  return `${tileBrand(item)} gift card`;
}

/** A shop ticket. Featured items show the exact price and cashback; others "From" and their rate ("3% back"). */
export function ShopTicket({ item, tag, fill = false }: { item: CatalogueItem; tag?: string; fill?: boolean }) {
  const { packages, currency } = item.bitrefill;
  // Full rate, or the base rate with "boost paused" once the pool cannot cover this brand's boost.
  const { rate, paused } = useDisplayRate(item.id);
  const pausedNote = paused ? <span className="boost-paused">boost paused</span> : null;
  const featured = item.displayPrice != null;
  const price = featured ? item.displayPrice! : Math.min(...packages);
  const whole = Number.isInteger(price);
  const fmt = (n: number) => formatMoney(whole ? Math.round(n) : Math.round(n * 100) / 100, currency, { cents: !whole });
  return (
    <Ticket
      className={fill ? "ticket-fill" : ""}
      href={`/checkout/${item.id}`}
      itemId={item.id}
      label={objectLabel(item)}
      title={item.name}
      subtitle={featured ? item.cardLabel : `Gift card · ${item.region}`}
      tag={tag}
      barcode={featured}
      stub={
        featured ? (
          <>
            <StubField label="Slice" icon={<StockIcon itemId={item.id} />}>
              <span className="accent">{formatMoney(cashbackValue(packages[0], rate), currency, { cents: true })}</span> of {item.stock.company} stock{pausedNote}
            </StubField>
            <StubField label="Stock">{item.stock.symbol}</StubField>
          </>
        ) : (
          <StubField label="Slice" icon={<StockIcon itemId={item.id} />}>
            <span className="accent">{ratePercent(rate)} back</span> in {item.stock.company} stock{pausedNote}
          </StubField>
        )
      }
    >
      <TicketPrice caption={featured ? "Price" : "From"}>
        <CountUp value={price} format={fmt} />
      </TicketPrice>
    </Ticket>
  );
}
