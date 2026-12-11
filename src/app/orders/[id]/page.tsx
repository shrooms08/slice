import { Suspense } from "react";
import Link from "next/link";
import { OrderView } from "@/components/orders/OrderView";

// The order page. Everything is loaded from /api/orders/<id>, so it works after a reload and when
// the customer comes back later with the link.
export default function OrderPage({ params }: PageProps<"/orders/[id]">) {
  return (
    <main className="order mx-auto flex w-full max-w-2xl flex-col gap-6 px-6 py-10">
      <Link href="/" className="text-sm text-foreground/60 underline">
        Back to shop
      </Link>
      <h1 className="text-3xl font-semibold">Your order</h1>
      <Suspense fallback={<p className="text-foreground/60">Loading your order...</p>}>
        {params.then(({ id }) => (
          <OrderView id={id} />
        ))}
      </Suspense>
    </main>
  );
}
