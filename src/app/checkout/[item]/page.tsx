import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { CATALOGUE, findItem, type CatalogueItem } from "@/lib/catalogue";
import { TEST_PRICE_USD } from "@/lib/payment";
import { isTestMode } from "@/lib/server/env";
import { Checkout } from "@/components/checkout/Checkout";
import { TopoArt } from "@/components/ui/TopoArt";

export function generateStaticParams() {
  return CATALOGUE.map((item) => ({ item: item.id }));
}

export default async function CheckoutPage({ params }: PageProps<"/checkout/[item]">) {
  const { item: id } = await params;
  const item = findItem(id);
  if (!item) notFound();

  const header = (
    <header className="flex flex-col gap-3">
      <h1 className="t-h1">{item.name}</h1>
      <p className="text-[clamp(18px,1.8cqw,22px)]">{item.cardLabel}</p>
      {item.checkoutNote && <p className="checkout-note body-dark text-[15px]">{item.checkoutNote}</p>}
    </header>
  );

  return (
    <section className="checkout panel panel-dark panel-first grain">
      <TopoArt panel="checkout" />
      <div className="inner">
        <Suspense fallback={<div className="flex flex-col gap-4">{header}<p className="body-dark">Loading checkout...</p></div>}>
          <CheckoutWithMode item={item} header={header} />
        </Suspense>
      </div>
    </section>
  );
}

// TEST_MODE is read per request so the checkout always shows what the server will charge.
async function CheckoutWithMode({ item, header }: { item: CatalogueItem; header: React.ReactNode }) {
  await connection();
  return <Checkout item={item} testPriceUsd={isTestMode() ? TEST_PRICE_USD : null} header={header} />;
}
