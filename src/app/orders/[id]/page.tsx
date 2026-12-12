import { Suspense } from "react";
import { OrderSkeleton } from "@/components/orders/OrderSkeleton";
import { OrderView } from "@/components/orders/OrderView";
import { TopoArt } from "@/components/ui/TopoArt";

// The order page. Everything is loaded from /api/orders/<id>, so it works after a reload and when
// the customer comes back later with the link.
export default function OrderPage({ params }: PageProps<"/orders/[id]">) {
  return (
    <section className="order panel panel-dark panel-first grain">
      <TopoArt panel="order" />
      <div className="order-inner">
        <h1 className="sr-only">Your order</h1>
        <Suspense fallback={<OrderSkeleton />}>
          {params.then(({ id }) => (
            <OrderView id={id} />
          ))}
        </Suspense>
      </div>
    </section>
  );
}
