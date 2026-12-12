import type { NextRequest } from "next/server";
import { json, jsonError, parseSolanaAddress, upstreamError } from "@/lib/server/api";
import { MissingEnvError } from "@/lib/server/env";
import { getSlices } from "@/lib/server/slices";

// GET /api/slices?address=<wallet>: the wallet's stock-token holdings (valued in USD and EUR with
// CoinGecko prices) and its Slice orders, newest first.
export async function GET(request: NextRequest) {
  const raw = request.nextUrl.searchParams.get("address");
  if (!raw) return jsonError(400, "missing_address", "Query parameter 'address' is required.");
  const owner = parseSolanaAddress(raw.trim());
  if (!owner) return jsonError(400, "invalid_address", "'address' must be a base58 Solana address.");
  try {
    return json(await getSlices(owner));
  } catch (e) {
    if (e instanceof MissingEnvError) {
      console.error("[slices]", e.message);
      return jsonError(500, "server_misconfigured", "My Slices is not configured on the server.");
    }
    return upstreamError(e, "your slices");
  }
}
