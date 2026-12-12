import Link from "next/link";
import { CATALOGUE } from "@/lib/catalogue";
import { FeaturedCard } from "@/components/shop/FeaturedCard";
import { ItemCard } from "@/components/shop/ItemCard";

// Shop: the featured item as a large card, then the rest as smaller cards.
export default function ShopPage() {
  const featured = CATALOGUE.filter((item) => item.featured);
  const others = CATALOGUE.filter((item) => !item.featured);
  return (
    <main className="shop mx-auto flex w-full max-w-4xl flex-col gap-8 px-6 py-10">
      <p className="text-sm">
        New here?{" "}
        <Link href="/demo" className="underline">
          See a demo
        </Link>{" "}
        of the whole flow, no wallet needed.
      </p>
      {featured.map((item) => (
        <FeaturedCard key={item.id} item={item} />
      ))}
      <section className="flex flex-col gap-4">
        <h2 className="text-xl font-semibold">More gift cards</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {others.map((item) => (
            <ItemCard key={item.id} item={item} />
          ))}
        </div>
      </section>
    </main>
  );
}
