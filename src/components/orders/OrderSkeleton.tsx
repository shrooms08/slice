import { Progress } from "@/components/ui/Progress";

/**
 * The order page while the order loads: the same size as the loaded page (the progress row,
 * invisible, and a ticket-sized box), so the footer and everything below never jump when the
 * order arrives.
 */
export function OrderSkeleton() {
  return (
    <div aria-busy="true">
      <div aria-hidden style={{ visibility: "hidden" }}>
        <Progress step={0} />
      </div>
      <div className="order-skeleton mt-[clamp(28px,4cqw,44px)]">
        <p className="muted-dark">Loading your order...</p>
      </div>
    </div>
  );
}
