// The exact text a wallet signs to reveal a gift code. Shared by the browser (to sign) and the
// server (to verify). No imports, so it is safe in client bundles.

/** Free: it is an off-chain message, not a transaction. */
export function revealMessage(orderId: string, wallet: string, issuedAt: string): string {
  return [
    "Slice: reveal my gift card code.",
    `Order: ${orderId}`,
    `Wallet: ${wallet}`,
    `Issued: ${issuedAt}`,
    "This signature does not move any funds.",
  ].join("\n");
}
