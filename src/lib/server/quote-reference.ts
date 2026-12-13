// Signed payment references. The server hands one out with each prepared transaction and
// accepts it back at verify time, so verify needs no database to know what was quoted.
// Format: base64url(JSON payload) + "." + base64url(HMAC-SHA256(QUOTE_SIGNING_SECRET, payload part)).
import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { quoteSigningSecret } from "@/lib/server/env";
import { type QuoteCashback, validQuoteCashback } from "@/lib/orders/rate";

export type QuoteReference = {
  v: 1;
  /** Random id. Also written into the transaction as a memo, binding the transaction to this quote. */
  id: string;
  item: string;
  package: number;
  payer: string;
  mint: string;
  /** USDC Slice must receive, in base units (6 decimals). */
  usdcDueRaw: string;
  /** Amount of the input token the payer sends, in raw base units. */
  payRaw: string;
  testMode: boolean;
  /** Deployment environment that issued it. Verify rejects references from another environment. */
  env: string;
  /** The transaction's blockhash: a transaction using it can only land while it is valid. */
  blockhash: string;
  lastValidBlockHeight: number;
  /** Issued at and expiry, Unix milliseconds. */
  iat: number;
  exp: number;
  /**
   * Cashback promised with this quote: base and boost rate (boost 0 when none applies, with the
   * reason) and the boost in dollars, held in the boost pool under this reference's id. Missing on
   * references issued before per-brand rates: those orders earn the flat 5%.
   */
  cb?: QuoteCashback;
};

const b64url = (buf: Buffer) => buf.toString("base64url");

function mac(payloadPart: string): Buffer {
  return createHmac("sha256", quoteSigningSecret()).update(payloadPart).digest();
}

export function newReferenceId(): string {
  return b64url(randomBytes(12));
}

/** The memo written into the payment transaction for a reference id. */
export { memoFor } from "@/lib/payment-verdict";

export function signReference(ref: QuoteReference): string {
  const payloadPart = b64url(Buffer.from(JSON.stringify(ref), "utf8"));
  return `${payloadPart}.${b64url(mac(payloadPart))}`;
}

/** Returns the payload when the signature is valid, otherwise null. Does not check expiry. */
export function readReference(token: string): QuoteReference | null {
  if (typeof token !== "string" || token.length > 2048) return null;
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [payloadPart, sigPart] = parts;
  const expected = mac(payloadPart);
  const given = Buffer.from(sigPart, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const ref = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8")) as QuoteReference;
    if (ref?.v !== 1 || typeof ref.id !== "string" || typeof ref.payer !== "string") return null;
    if (!Number.isFinite(ref.exp) || !Number.isFinite(ref.iat) || !/^\d+$/.test(ref.usdcDueRaw)) return null;
    if (typeof ref.env !== "string" || typeof ref.blockhash !== "string" || typeof ref.testMode !== "boolean") return null;
    if (ref.cb !== undefined && !validQuoteCashback(ref.cb)) return null;
    return ref;
  } catch {
    return null;
  }
}

/** The environment this server runs in, e.g. "production", "preview" or "development". */
export function deploymentEnv(): string {
  return process.env.VERCEL_ENV || process.env.NODE_ENV || "local";
}
