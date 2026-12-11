import { test } from "node:test";
import assert from "node:assert/strict";
import { memoFor, paymentVerdict, type LandedTransaction, type ReferenceFacts } from "./payment-verdict.ts";

const SIG = "5".repeat(88);
const PAYER = "GfR6TUrxYexzVv6rtyMTt9kRCuEkTViBAJNcLXFMYvKK";
const ref: ReferenceFacts = { id: "abc123", payer: PAYER, usdcDueRaw: "20000", testMode: true, lastValidBlockHeight: 1_000 };
const landed = (over: Partial<LandedTransaction> = {}): LandedTransaction => ({
  failed: false,
  feePayer: PAYER,
  feePayerSigned: true,
  sliceMemos: [memoFor(ref.id)],
  sliceUsdcBefore: 0n,
  sliceUsdcAfter: 20_202n,
  ...over,
});

test("landed before expiry: paid", () => {
  const v = paymentVerdict(SIG, ref, { landed: true, tx: landed() });
  assert.deepEqual(v, { paid: true, signature: SIG, usdcReceivedRaw: "20202", usdcDueRaw: "20000", testMode: true });
});

test("landed after the 60 second expiry: still paid (time is not checked once sent)", () => {
  // The verdict has no notion of wall-clock time: a late landing with the right payer, memo and
  // amount is paid. (Same facts as above; a landed transaction carries no expiry input.)
  const v = paymentVerdict(SIG, ref, { landed: true, tx: landed({ sliceUsdcBefore: 1_000_000n, sliceUsdcAfter: 1_020_000n }) });
  assert.equal(v.paid, true);
});

test("never landed: 'nothing was paid' only once the last valid block height has passed and the signature is absent", () => {
  const expired = paymentVerdict(SIG, ref, { landed: false, blockHeightBeforeLookup: 1_001, statusFound: false });
  assert.equal(expired.paid, false);
  assert.equal(!expired.paid && expired.reason, "never_landed");
});

test("not landed yet but still within the blockhash lifetime: pending, never 'nothing was paid'", () => {
  const v = paymentVerdict(SIG, ref, { landed: false, blockHeightBeforeLookup: 1_000, statusFound: false });
  assert.equal(!v.paid && v.reason, "not_found");
});

test("signature known to the network but not yet confirmed: pending, even past the height", () => {
  const v = paymentVerdict(SIG, ref, { landed: false, blockHeightBeforeLookup: 5_000, statusFound: true });
  assert.equal(!v.paid && v.reason, "not_found");
});

test("the checks that still apply to landed transactions", () => {
  const reason = (tx: LandedTransaction) => {
    const v = paymentVerdict(SIG, ref, { landed: true, tx });
    return v.paid ? "paid" : v.reason;
  };
  assert.equal(reason(landed({ failed: true })), "transaction_failed");
  assert.equal(reason(landed({ feePayer: "someone-else" })), "payer_mismatch");
  assert.equal(reason(landed({ feePayerSigned: false })), "payer_mismatch");
  assert.equal(reason(landed({ sliceMemos: [] })), "reference_mismatch");
  assert.equal(reason(landed({ sliceMemos: [memoFor(ref.id), memoFor("other")] })), "reference_mismatch");
  assert.equal(reason(landed({ sliceUsdcAfter: 19_999n })), "payment_short");
});
