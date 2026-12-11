import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { CATALOGUE, findItem, type CatalogueItem } from "@/lib/catalogue";
import { TEST_PRICE_USD } from "@/lib/payment";
import { isTestMode } from "@/lib/server/env";
import { Checkout } from "@/components/checkout/Checkout";

export function generateStaticParams() {
  return CATALOGUE.map((item) => ({ item: item.id }));
}

export default async function CheckoutPage({ params }: PageProps<"/checkout/[item]">) {
  const { item: id } = await params;
  const item = findItem(id);
  if (!item) notFound();

  return (
    <main className="checkout mx-auto flex w-full max-w-2xl flex-col gap-6 px-6 py-10">
      <Link href="/" className="text-sm text-foreground/60 underline">
        Back to shop
      </Link>
      <header className="flex flex-col gap-1">
        <h1 className="text-3xl font-semibold">{item.name}</h1>
        <p className="text-foreground/60">{item.cardLabel}</p>
        {item.checkoutNote && <p className="checkout-note">{item.checkoutNote}</p>}
      </header>
      <Suspense fallback={<p className="text-foreground/60">Loading checkout...</p>}>
        <CheckoutWithMode item={item} />
      </Suspense>
    </main>
  );
}

// TEST_MODE is read per request so the checkout always shows what the server will charge.
async function CheckoutWithMode({ item }: { item: CatalogueItem }) {
  await connection();
  return <Checkout item={item} testPriceUsd={isTestMode() ? TEST_PRICE_USD : null} />;
}
