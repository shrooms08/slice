import { json, jsonError, upstreamError } from "@/lib/server/api";
import { MissingEnvError } from "@/lib/server/env";
import { InvalidReferenceError, SendError, sendPayment } from "@/lib/server/pay";

// POST /api/pay/send  { transaction, reference, rebroadcast }
// Broadcasts a transaction the payer's wallet signed (base64) through the configured RPC and
// answers with its current status. The client calls it once, then again every 2 seconds
// (rebroadcast: true) until the transaction is confirmed or its blockhash expires.
export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonError(400, "invalid_body", "Send a JSON object: { transaction, reference, rebroadcast }.");
  }
  const { transaction, reference, rebroadcast } = body;
  if (typeof transaction !== "string" || !transaction || transaction.length > 4096) {
    return jsonError(400, "invalid_transaction", "'transaction' must be a base64 signed transaction.");
  }
  if (typeof reference !== "string" || !reference) return jsonError(400, "missing_reference", "'reference' is required.");

  try {
    return json(await sendPayment(transaction, reference, rebroadcast === true));
  } catch (e) {
    if (e instanceof InvalidReferenceError) return jsonError(400, "invalid_reference", e.message);
    if (e instanceof SendError) return jsonError(e.status, e.code, e.message);
    if (e instanceof MissingEnvError) {
      console.error("[pay/send]", e.message);
      return jsonError(500, "server_misconfigured", "Payments are not configured on the server.");
    }
    console.error("[pay/send] failed:", e instanceof Error ? e.message : e);
    return upstreamError(e, "payment broadcast");
  }
}
