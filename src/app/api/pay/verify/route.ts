import { json, jsonError, upstreamError } from "@/lib/server/api";
import { MissingEnvError } from "@/lib/server/env";
import { InvalidReferenceError, verifyPayment } from "@/lib/server/pay";

const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;

// POST /api/pay/verify  { signature, reference }
// Checks a confirmed transaction against the signed reference from /api/pay/prepare.
// Answers { paid: true } or { paid: false, reason, message }.
export async function POST(request: Request) {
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
    return json(await verifyPayment(signature, reference));
  } catch (e) {
    if (e instanceof InvalidReferenceError) return jsonError(400, "invalid_reference", e.message);
    if (e instanceof MissingEnvError) {
      console.error("[pay/verify]", e.message);
      return jsonError(500, "server_misconfigured", "Payments are not configured on the server.");
    }
    console.error("[pay/verify] failed:", e instanceof Error ? e.message : e);
    return upstreamError(e, "payment status");
  }
}
