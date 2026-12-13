// Payment reference ids: 12 random bytes, base64url, always REFERENCE_ID_LENGTH (16) characters,
// so the memo "slice:<id>" is a fixed MEMO_BYTES long. Node only (server and tests).
import { randomBytes } from "node:crypto";

export function newReferenceId(): string {
  return randomBytes(12).toString("base64url");
}
