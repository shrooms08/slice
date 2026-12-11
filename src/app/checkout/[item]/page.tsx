import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CATALOGUE, findItem } from "@/lib/catalogue";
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
      </header>
      <Suspense fallback={<p className="text-foreground/60">Loading checkout...</p>}>
        <Checkout item={item} />
      </Suspense>
    </main>
  );
}
