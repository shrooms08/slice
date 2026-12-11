import type { NextRequest } from "next/server";
import { json, jsonError } from "@/lib/server/api";
import { MissingEnvError } from "@/lib/server/env";
import { getPublicOrder } from "@/lib/server/orders";

const ORDER_ID = /^[A-Za-z0-9_-]{8,64}$/;

// Opening an order page can resume stalled processing (after()); allow the full budget.
export const maxDuration = 300;

// GET /api/orders/<id>: the order's progress. Never includes the gift code.
export async function GET(_request: NextRequest, ctx: RouteContext<"/api/orders/[id]">) {
  const { id } = await ctx.params;
  if (!ORDER_ID.test(id)) return jsonError(400, "invalid_order_id", "Invalid order id.");
  try {
    const order = await getPublicOrder(id);
    if (!order) return jsonError(404, "not_found", "No such order.");
    return json(order);
  } catch (e) {
    if (e instanceof MissingEnvError) {
      console.error("[orders]", e.message);
      return jsonError(500, "server_misconfigured", "Orders are not configured on the server.");
    }
    console.error("[orders] read failed:", e instanceof Error ? e.message : e);
    return jsonError(502, "order_unavailable", "Could not load the order. Try again shortly.");
  }
}
