import { findItem, isItemPackage } from "@/lib/catalogue";
import { limitRequest } from "@/lib/server/rate-limit";
import { json, jsonError, parseSolanaAddress, upstreamError } from "@/lib/server/api";
import { MissingEnvError } from "@/lib/server/env";
import { preparePayment, toPaymentError } from "@/lib/server/pay";

// POST /api/pay/prepare  { item, package, mint, payer }
// Returns an unsigned transaction that pays Slice in USDC, plus a signed reference for /api/pay/verify.
// Native SOL is paid with the wrapped SOL mint (So111...112).
export async function POST(request: Request) {
  const limited = await limitRequest(request, "pay-prepare");
  if (limited) return limited;
  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonError(400, "invalid_body", "Send a JSON object: { item, package, mint, payer }.");
  }

  if (typeof body.item !== "string" || !body.item) return jsonError(400, "missing_item", "'item' is required.");
  const item = findItem(body.item);
  if (!item) return jsonError(404, "unknown_item", `No catalogue item '${body.item.slice(0, 64)}'.`);

  const packageValue = typeof body.package === "number" ? body.package : NaN;
  if (!isItemPackage(item, packageValue)) {
    return jsonError(400, "invalid_package", `'package' must be one of ${item.bitrefill.packages.join(", ")} for ${item.name}.`);
  }

  const mintKey = typeof body.mint === "string" ? parseSolanaAddress(body.mint.trim()) : null;
  if (!mintKey) return jsonError(400, "invalid_mint", "'mint' must be a base58 Solana mint address.");

  const payer = typeof body.payer === "string" ? parseSolanaAddress(body.payer.trim()) : null;
  if (!payer) return jsonError(400, "invalid_payer", "'payer' must be a base58 Solana wallet address.");

  try {
    return json(await preparePayment({ item, packageValue, mint: mintKey.toBase58(), payer }));
  } catch (e) {
    const paymentError = toPaymentError(e);
    if (paymentError) return jsonError(paymentError.status, paymentError.code, paymentError.message);
    if (e instanceof MissingEnvError) {
      console.error("[pay/prepare]", e.message);
      return jsonError(500, "server_misconfigured", "Payments are not configured on the server.");
    }
    return upstreamError(e, "payment");
  }
}
