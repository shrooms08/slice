import { limitRequest } from "@/lib/server/rate-limit";
import { json, jsonError, upstreamError } from "@/lib/server/api";
import { MissingEnvError } from "@/lib/server/env";
import { fulfilPayment } from "@/lib/server/orders";
import { InvalidReferenceError } from "@/lib/server/pay";

const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;

// Card purchase and cashback continue after the response (after()); allow the full budget.
export const maxDuration = 300;

// POST /api/order/fulfil  { signature, reference }
// Re-verifies the payment at finalized commitment, creates the one order for it, and starts
// buying the card. 200 { orderId }, 202 while the payment finalizes, 409 if it was not paid.
export async function POST(request: Request) {
  const limited = await limitRequest(request, "order-fulfil");
  if (limited) return limited;
  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonError(400, "invalid_body", "Send a JSON object: { signature, reference }.");
  }
  const { signature, reference } = body;
  if (typeof signature !== "string" || !SIGNATURE.test(signature)) {
    return jsonError(400, "invalid_signature", "'signature' must be a base58 transaction signature.");
  }
  if (typeof reference !== "string" || !reference) return jsonError(400, "missing_reference", "'reference' is required.");

  try {
    const result = await fulfilPayment(signature, reference);
    if (result.state === "ordered") return json({ orderId: result.orderId });
    if (result.state === "finalizing") {
      return Response.json({ state: "finalizing" }, { status: 202, headers: { "Cache-Control": "no-store", "Retry-After": "3" } });
    }
    return jsonError(409, result.reason, result.message);
  } catch (e) {
    if (e instanceof InvalidReferenceError) return jsonError(400, "invalid_reference", e.message);
    if (e instanceof MissingEnvError) {
      console.error("[order/fulfil]", e.message);
      return jsonError(500, "server_misconfigured", "Orders are not configured on the server.");
    }
    console.error("[order/fulfil] failed:", e instanceof Error ? e.message : e);
    return upstreamError(e, "the order");
  }
}
