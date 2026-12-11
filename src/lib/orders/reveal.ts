// "Reveal code" proof: the paying wallet signs a free, off-chain message. Portable, unit tested.
import { createPublicKey, verify } from "node:crypto";
import { revealMessage } from "./reveal-message.ts";

export { revealMessage };

/** How long a signed reveal message stays valid. */
export const REVEAL_MESSAGE_TTL_MS = 5 * 60_000;

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function base58Decode(s: string): Uint8Array {
  let n = 0n;
  for (const c of s) {
    const i = ALPHABET.indexOf(c);
    if (i < 0) throw new Error("Invalid base58 character.");
    n = n * 58n + BigInt(i);
  }
  const bytes: number[] = [];
  while (n > 0n) {
    bytes.unshift(Number(n % 256n));
    n /= 256n;
  }
  for (const c of s) {
    if (c !== "1") break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}

/** Ed25519 check of a wallet signature over a message, with Node's crypto (no extra library). */
export function verifyWalletSignature(wallet: string, message: string, signatureBase64: string): boolean {
  try {
    const publicKey = base58Decode(wallet);
    const signature = Buffer.from(signatureBase64, "base64");
    if (publicKey.length !== 32 || signature.length !== 64) return false;
    const key = createPublicKey({
      key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(publicKey).toString("base64url") },
      format: "jwk",
    });
    return verify(null, Buffer.from(message, "utf8"), key, signature);
  } catch {
    return false;
  }
}

export type RevealCheck =
  | { ok: true }
  | { ok: false; reason: "wrong_wallet" | "bad_signature" | "expired" | "bad_time" };

/** All checks before a code may be returned: right wallet, valid signature, fresh message. */
export function checkReveal(opts: {
  orderId: string;
  orderPayer: string;
  wallet: string;
  issuedAt: string;
  signatureBase64: string;
  now?: number;
}): RevealCheck {
  if (opts.wallet !== opts.orderPayer) return { ok: false, reason: "wrong_wallet" };
  const issued = Date.parse(opts.issuedAt);
  const now = opts.now ?? Date.now();
  if (!Number.isFinite(issued) || issued > now + 60_000) return { ok: false, reason: "bad_time" };
  if (now - issued > REVEAL_MESSAGE_TTL_MS) return { ok: false, reason: "expired" };
  const message = revealMessage(opts.orderId, opts.wallet, opts.issuedAt);
  if (!verifyWalletSignature(opts.wallet, message, opts.signatureBase64)) return { ok: false, reason: "bad_signature" };
  return { ok: true };
}
