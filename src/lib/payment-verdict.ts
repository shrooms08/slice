// Decides whether a payment was made, from facts read off the chain. Pure, unit tested.
// The 60 second quote expiry limits only when a payment may be signed and sent. Once sent, a
// transaction that landed is judged only on the reference, payer, memo and USDC received.
import type { VerifyResponse } from "@/lib/api-types";

export type ReferenceFacts = {
  id: string;
  payer: string;
  usdcDueRaw: string;
  testMode: boolean;
  /** Last block height at which the quoted blockhash is valid. */
  lastValidBlockHeight: number;
};

export type LandedTransaction = {
  failed: boolean;
  feePayer: string;
  feePayerSigned: boolean;
  /** All memos in the transaction that start with "slice:". */
  sliceMemos: string[];
  /** USDC (raw) held by Slice-owned accounts before and after the transaction. */
  sliceUsdcBefore: bigint;
  sliceUsdcAfter: bigint;
};

export type ChainFacts =
  | { landed: true; tx: LandedTransaction }
  | {
      landed: false;
      /** Block height read BEFORE looking the signature up. */
      blockHeightBeforeLookup: number;
      /** Whether the network knows the signature at all (getSignatureStatuses with history). */
      statusFound: boolean;
    };

export function memoFor(id: string): string {
  return `slice:${id}`;
}

export function paymentVerdict(signature: string, ref: ReferenceFacts, facts: ChainFacts): VerifyResponse {
  const fail = (reason: Extract<VerifyResponse, { paid: false }>["reason"], message: string): VerifyResponse => ({
    paid: false,
    signature,
    reason,
    message,
  });

  if (!facts.landed) {
    // A transaction can only land at a block height up to its blockhash's last valid height. If
    // that height had already passed before we looked, and the network has no record of the
    // signature, it can never land: nothing was paid.
    if (!facts.statusFound && facts.blockHeightBeforeLookup > ref.lastValidBlockHeight) {
      return fail("never_landed", "The payment did not land before its price expired. Nothing was paid.");
    }
    return fail("not_found", "The transaction is not confirmed yet.");
  }

  const tx = facts.tx;
  if (tx.failed) return fail("transaction_failed", "The transaction failed onchain. Nothing was paid.");
  if (!tx.feePayerSigned || tx.feePayer !== ref.payer) {
    return fail("payer_mismatch", "This transaction was not paid by the wallet the quote was for.");
  }
  // Exactly one Slice memo, and it must be this quote's: one transaction cannot pay two quotes.
  if (tx.sliceMemos.length !== 1 || tx.sliceMemos[0] !== memoFor(ref.id)) {
    return fail("reference_mismatch", "This transaction does not belong to this payment quote.");
  }
  const received = tx.sliceUsdcAfter - tx.sliceUsdcBefore;
  const due = BigInt(ref.usdcDueRaw);
  if (received < due) {
    return fail(
      "payment_short",
      `Slice received ${(Number(received) / 1e6).toFixed(6)} USDC but ${(Number(due) / 1e6).toFixed(6)} USDC was due.`,
    );
  }
  // No time check here: if it landed and paid in full, it is paid, however late it landed.
  return { paid: true, signature, usdcReceivedRaw: received.toString(), usdcDueRaw: due.toString(), testMode: ref.testMode };
}
