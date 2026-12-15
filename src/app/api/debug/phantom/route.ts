import { debugAllowed, isDebugVariant, isPickableVenue } from "@/lib/debug-phantom";
import { json, jsonError, parseSolanaAddress, upstreamError } from "@/lib/server/api";
import { buildDebugVariant } from "@/lib/server/debug-phantom";
import { isTestMode, MissingEnvError } from "@/lib/server/env";
import { toPaymentError } from "@/lib/server/pay";
import { limitRequest } from "@/lib/server/rate-limit";

// POST /api/debug/phantom  { variant, mint, payer, venue? }  (venue: variant V only)
// TEST_MODE only. Builds one transaction variant of a $0.02 Nike test payment and simulates it, for
// /debug/phantom. Creates no quote reference, no boost hold and no order; never signs or sends.
export async function POST(request: Request) {
  if (!debugAllowed(isTestMode())) return jsonError(404, "not_found", "Not available.");
  const limited = await limitRequest(request, "debug-phantom");
  if (limited) return limited;
  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonError(400, "invalid_body", "Send a JSON object: { variant, mint, payer }.");
  }
  if (!isDebugVariant(body.variant)) return jsonError(400, "invalid_variant", "'variant' must be one of A, V, B, C, D, E, F, G.");
  const mint = typeof body.mint === "string" ? parseSolanaAddress(body.mint.trim()) : null;
  if (!mint) return jsonError(400, "invalid_mint", "'mint' must be a base58 Solana mint address.");
  const payer = typeof body.payer === "string" ? parseSolanaAddress(body.payer.trim()) : null;
  if (!payer) return jsonError(400, "invalid_payer", "'payer' must be a base58 Solana address.");

  let venue: string | undefined;
  if (body.variant === "V") {
    if (!isPickableVenue(body.venue)) return jsonError(400, "invalid_venue", "'venue' must be one of Jupiter's venue labels.");
    venue = body.venue;
  }

  try {
    return json(await buildDebugVariant(body.variant, mint.toBase58(), payer, venue));
  } catch (e) {
    const pe = toPaymentError(e);
    if (pe) return jsonError(pe.status, pe.code, pe.message);
    if (e instanceof MissingEnvError) return jsonError(500, "server_misconfigured", "Not configured on the server.");
    console.error("[debug/phantom] failed:", e instanceof Error ? e.message : e);
    return upstreamError(e, "debug transaction");
  }
}
