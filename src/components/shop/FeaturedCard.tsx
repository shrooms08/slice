import Link from "next/link";
import type { CatalogueItem } from "@/lib/catalogue";
import { cashbackLine, itemPrice } from "./ItemCard";

/** The large hero card for the featured item. Text only: no brand logos or artwork. */
export function FeaturedCard({ item }: { item: CatalogueItem }) {
  return (
    <Link
      href={`/checkout/${item.id}`}
      className="featured-card flex flex-col gap-3 rounded-xl border border-foreground/20 p-8 hover:border-foreground/40"
    >
      <p className="text-sm uppercase tracking-wide text-foreground/60">Featured</p>
      <h2 className="text-4xl font-semibold">{item.name}</h2>
      <p className="text-lg">
        Buy {item.name} with any token. Get a slice of {item.stock.company}.
      </p>
      <p className="text-sm text-foreground/60">Delivered as {item.cardLabel}</p>
      <div className="mt-2 flex flex-wrap items-baseline gap-4">
        <span className="font-mono text-2xl">{itemPrice(item)}</span>
        <span>{cashbackLine(item)}</span>
      </div>
      <span className="mt-2 self-start rounded-md border border-foreground/30 px-4 py-2">Buy {item.name}</span>
    </Link>
  );
}
