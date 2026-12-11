// Gift code encryption at rest: AES-256-GCM with ORDER_ENCRYPTION_KEY (32 bytes, base64). Portable.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

function keyFrom(secret: string): Buffer {
  const key = Buffer.from(secret, "base64");
  if (key.length !== 32) throw new Error("ORDER_ENCRYPTION_KEY must be 32 bytes, base64-encoded.");
  return key;
}

/** Returns "v1.<iv>.<tag>.<ciphertext>", all base64url. The order id is bound as associated data. */
export function encryptCode(code: string, secret: string, orderId: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFrom(secret), iv);
  cipher.setAAD(Buffer.from(orderId, "utf8"));
  const data = Buffer.concat([cipher.update(code, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}

export function decryptCode(sealed: string, secret: string, orderId: string): string {
  const [v, iv, tag, data] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || !data) throw new Error("Unknown encrypted code format.");
  const decipher = createDecipheriv("aes-256-gcm", keyFrom(secret), Buffer.from(iv, "base64url"));
  decipher.setAAD(Buffer.from(orderId, "utf8"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}
