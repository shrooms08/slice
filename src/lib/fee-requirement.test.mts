import { test } from "node:test";
import assert from "node:assert/strict";
import {
  affordability,
  cappedComputeUnitPrice,
  PRIORITY_FEE_CAP_LAMPORTS,
  priorityFeeLamports,
  solRequirement,
} from "./fee-requirement.ts";

// Fixtures: mainnet RPC answers to getMinimumBalanceForRentExemption on 2026-12-11, for 0 bytes
// and a 165-byte token account. The app fetches these from RPC; they are only test inputs here.
const RENT_EXEMPT_0 = 329_600;
const TOKEN_ACCOUNT_RENT = 754_475;

test("priority fee rounds up micro-lamports to whole lamports", () => {
  assert.equal(priorityFeeLamports(120_000, 300), 36);
  assert.equal(priorityFeeLamports(1, 1), 1);
  assert.equal(priorityFeeLamports(200_000, 0), 0);
});

test("requirement adds fee, created-account rent, payer rent minimum and margin", () => {
  const r = solRequirement({
    signatures: 1,
    computeUnitLimit: 120_000,
    microLamportsPerComputeUnit: 300,
    createdAccountRents: [TOKEN_ACCOUNT_RENT, TOKEN_ACCOUNT_RENT], // Slice's USDC account + temporary wSOL
    payerRentExemptMinimum: RENT_EXEMPT_0,
  });
  assert.equal(r.baseFee, 5_000);
  assert.equal(r.priorityFee, 36);
  assert.equal(r.networkFee, 5_036);
  assert.equal(r.rent, 1_508_950);
  assert.equal(r.margin, 500_000);
  assert.equal(r.total, 5_036 + 1_508_950 + 329_600 + 500_000); // 2,343,586 lamports
});

test("a wallet with 0.0102 SOL can pay a 0.02 USD SOL payment on the first payment", () => {
  // The accounts a real first payment with SOL creates (measured): Slice's USDC account, the
  // temporary wSOL account and the payer's own USDC account. Compute budget values illustrative.
  const r = solRequirement({
    signatures: 1,
    computeUnitLimit: 128_745,
    microLamportsPerComputeUnit: 300,
    createdAccountRents: [TOKEN_ACCOUNT_RENT, TOKEN_ACCOUNT_RENT, TOKEN_ACCOUNT_RENT],
    payerRentExemptMinimum: RENT_EXEMPT_0,
  });
  assert.equal(r.total, 5_039 + 2_263_425 + 329_600 + 500_000); // 3,098,064 lamports
  const amount = 350_634n; // 0.02 USD of SOL, as quoted
  const wallet = 10_200_000n; // 0.0102 SOL
  assert.deepEqual(
    affordability({ payWithSol: true, balanceRaw: wallet, amountRaw: amount, solLamports: wallet, requirementLamports: r.total }),
    { ok: true },
  );
  // The old flat 0.01 SOL reserve would have refused it: 0.0102 - 0.01 < 0.00035.
  assert.ok(wallet - 10_000_000n < amount);
});

test("SOL payment fails when amount + requirement exceeds the balance", () => {
  const res = affordability({ payWithSol: true, balanceRaw: 3_000_000n, amountRaw: 350_634n, solLamports: 3_000_000n, requirementLamports: 3_098_064 });
  assert.deepEqual(res, { ok: false, reason: "balance" });
});

test("token payment needs the token amount and SOL for fees, reported separately", () => {
  const base = { payWithSol: false, amountRaw: 20_000n, requirementLamports: 3_440_000 };
  assert.deepEqual(affordability({ ...base, balanceRaw: 50_000n, solLamports: 4_000_000n }), { ok: true });
  assert.deepEqual(affordability({ ...base, balanceRaw: 10_000n, solLamports: 4_000_000n }), { ok: false, reason: "balance" });
  assert.deepEqual(affordability({ ...base, balanceRaw: 50_000n, solLamports: 1_000_000n }), { ok: false, reason: "sol_fees" });
});

test("priority price: highest suggestion, floor when the network suggests nothing", () => {
  assert.equal(cappedComputeUnitPrice([2_000, 100_000, 0], 130_000), 100_000);
  assert.equal(cappedComputeUnitPrice([0, 0], 130_000), 10_000);
  assert.equal(cappedComputeUnitPrice([], 130_000), 10_000);
});

test("priority fee is capped at 0.0001 SOL for any compute limit", () => {
  for (const limit of [30_000, 130_000, 400_000, 1_400_000]) {
    const price = cappedComputeUnitPrice([13_500_000], limit); // a "very high" market
    assert.ok(priorityFeeLamports(limit, price) <= PRIORITY_FEE_CAP_LAMPORTS, `limit ${limit}`);
  }
  assert.equal(cappedComputeUnitPrice([13_500_000], 130_000), 769_230);
});
