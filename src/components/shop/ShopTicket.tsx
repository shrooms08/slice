"use client";

import { CASHBACK_RATE, type CatalogueItem } from "@/lib/catalogue";
import { formatMoney } from "@/lib/format";
import { cashbackValue } from "@/lib/pricing";
import { CountUp } from "@/components/ui/motion";
import { StubField, Ticket, TicketPrice } from "@/components/ui/Ticket";

/** Brand shown on the product tile. GTA 6 sells an Xbox card, so its tile says Xbox. */
export function tileBrand(item: CatalogueItem): string {
  return item.id === "gta-6" ? "Xbox" : item.name;
}

/** A shop ticket. Featured items show the exact price and cashback; others "From" and "5% back". */
export function ShopTicket({ item, tag }: { item: CatalogueItem; tag?: string }) {
  const { packages, currency } = item.bitrefill;
  const featured = item.displayPrice != null;
  const price = featured ? item.displayPrice! : Math.min(...packages);
  const whole = Number.isInteger(price);
  const fmt = (n: number) => formatMoney(whole ? Math.round(n) : Math.round(n * 100) / 100, currency, { cents: !whole });
  return (
    <Ticket
      href={`/checkout/${item.id}`}
      brand={tileBrand(item)}
      title={item.name}
      subtitle={featured ? item.cardLabel : "Gift card"}
      tag={tag}
      barcode={featured}
      stub={
        featured ? (
          <>
            <StubField label="Slice">
              <span className="accent">{formatMoney(cashbackValue(packages[0]), currency, { cents: true })}</span> of {item.stock.company} stock
            </StubField>
            <StubField label="Stock">{item.stock.symbol}</StubField>
          </>
        ) : (
          <StubField label="Slice">
            <span className="accent">{Math.round(CASHBACK_RATE * 100)}% back</span> in {item.stock.company} stock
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
