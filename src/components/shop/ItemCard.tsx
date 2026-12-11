import Link from "next/link";
import { CASHBACK_RATE, type CatalogueItem } from "@/lib/catalogue";
import { formatMoney, formatPriceRange } from "@/lib/format";

export function itemPrice(item: CatalogueItem): string {
  const { packages, currency } = item.bitrefill;
  return item.displayPrice != null ? formatMoney(item.displayPrice, currency) : formatPriceRange(packages, currency);
}

export function cashbackLine(item: CatalogueItem): string {
  return `${Math.round(CASHBACK_RATE * 100)}% back in ${item.stock.company} stock`;
}

/** A smaller shop card. Text only: no brand logos or artwork. */
export function ItemCard({ item }: { item: CatalogueItem }) {
  return (
    <Link
      href={`/checkout/${item.id}`}
      className="item-card flex flex-col gap-1 rounded-lg border border-foreground/15 p-4 hover:border-foreground/40"
    >
      <h3 className="text-lg font-semibold">{item.name}</h3>
      <p className="text-sm text-foreground/60">{item.cardLabel}</p>
      <p className="mt-2 font-mono">{itemPrice(item)}</p>
      <p className="text-sm">{cashbackLine(item)}</p>
    </Link>
  );
}
