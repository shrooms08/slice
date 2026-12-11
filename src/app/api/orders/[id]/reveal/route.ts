import type { NextRequest } from "next/server";
import { json, jsonError } from "@/lib/server/api";
import { MissingEnvError } from "@/lib/server/env";
import { revealCode } from "@/lib/server/orders";

const ORDER_ID = /^[A-Za-z0-9_-]{8,64}$/;

// POST /api/orders/<id>/reveal  { wallet, issuedAt, signature }
// Returns the card's redemption details ({ code, pin, link, instructions }) only when the paying
// wallet signed the reveal message (free, off-chain). The order id alone is not enough.
export async function POST(request: NextRequest, ctx: RouteContext<"/api/orders/[id]/reveal">) {
  const { id } = await ctx.params;
  if (!ORDER_ID.test(id)) return jsonError(400, "invalid_order_id", "Invalid order id.");
  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonError(400, "invalid_body", "Send a JSON object: { wallet, issuedAt, signature }.");
  }
  const { wallet, issuedAt, signature } = body;
  if (typeof wallet !== "string" || typeof issuedAt !== "string" || typeof signature !== "string") {
    return jsonError(400, "invalid_body", "'wallet', 'issuedAt' and 'signature' are required.");
  }
  try {
    const result = await revealCode(id, wallet, issuedAt, signature);
    if (!result.ok) return jsonError(result.status, result.reason, result.message);
    return json(result.redemption);
  } catch (e) {
    if (e instanceof MissingEnvError) {
      console.error("[orders/reveal]", e.message);
      return jsonError(500, "server_misconfigured", "Orders are not configured on the server.");
    }
    console.error("[orders/reveal] failed:", e instanceof Error ? e.message : e);
    return jsonError(502, "reveal_unavailable", "Could not reveal the code. Try again shortly.");
  }
}
