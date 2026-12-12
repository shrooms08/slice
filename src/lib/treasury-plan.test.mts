import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkBuy,
  checkPlan,
  grossUpForFee,
  parsePay,
  parseUsd,
  transferFeeAt,
  transferFeeOn,
  usdToRaw,
  type BuyCost,
} from "./treasury-plan.ts";

const RESERVE = 1_390_880; // 0-byte rent-exempt minimum (890,880) + safety margin (500,000)
const STOCK_RENT = 2_136_720; // a 179-byte Token-2022 stock account
const WSOL_RENT = 2_039_280; // a 165-byte wrapped SOL account
const FEE = 105_000; // base fee + priority fee cap

const usdgBuy: BuyCost = { payRaw: 20_000n, payIsSol: false, feeLamports: FEE, newAccountRent: STOCK_RENT, tempAccountRent: 0 };
const solBuy: BuyCost = { payRaw: 150_000n, payIsSol: true, feeLamports: FEE, newAccountRent: STOCK_RENT, tempAccountRent: WSOL_RENT };

test("--pay and amount parsing", () => {
  assert.equal(parsePay(undefined), "usdc");
  assert.equal(parsePay("USDG"), "usdg");
  assert.equal(parsePay("sol"), "sol");
  assert.equal(parsePay("eth"), null);
  assert.equal(parseUsd("0.02"), 0.02);
  assert.equal(parseUsd("0"), null);
  assert.equal(parseUsd("-1"), null);
  assert.equal(parseUsd("0.0000001"), null);
});

test("dollar value to raw units: USDG, SOL, and a scaled amount", () => {
  assert.equal(usdToRaw(0.02, 1, 1, 6), 20_000n); // $0.02 of USDG at $1
  assert.equal(usdToRaw(0.02, 1.0001, 1, 6), 19_999n); // rounds up, never short by a unit
  assert.equal(usdToRaw(0.02, 133.33, 1, 9), 150_004n); // lamports of SOL
  assert.equal(usdToRaw(1, 100, 10, 8), 100_000n); // multiplier 10: 0.01 UI is 0.001 raw-whole
  assert.throws(() => usdToRaw(1, 0, 1, 6));
});

test("Token-2022 transfer fee: epoch choice, cap and gross-up", () => {
  const config = {
    olderTransferFee: { epoch: 700, transferFeeBasisPoints: 0, maximumFee: 0 },
    newerTransferFee: { epoch: 800, transferFeeBasisPoints: 50, maximumFee: "1000" },
  };
  assert.deepEqual(transferFeeAt(config, 799), { basisPoints: 0, maximumFee: 0n });
  const fee = transferFeeAt(config, 800);
  assert.deepEqual(fee, { basisPoints: 50, maximumFee: 1000n });
  assert.equal(transferFeeOn(20_000n, fee), 100n);
  assert.equal(transferFeeOn(10_000_000n, fee), 1000n); // capped
  const gross = grossUpForFee(20_000n, fee);
  assert.ok(gross - transferFeeOn(gross, fee) >= 20_000n);
  assert.ok(gross - 1n - transferFeeOn(gross - 1n, fee) < 20_000n, "smallest such amount");
  assert.equal(grossUpForFee(10_000_000n, fee), 10_001_000n); // past the cap: net + maximum fee
  assert.equal(grossUpForFee(20_000n, transferFeeAt(null, 900)), 20_000n); // no fee config
});

test("one buy: enough of everything keeps the reserve", () => {
  const need = BigInt(FEE + STOCK_RENT + RESERVE);
  const r = checkBuy({ solLamports: need, payRaw: 20_000n }, usdgBuy, RESERVE);
  assert.equal(r.ok, true);
  assert.equal(r.solNeeded, need);
  assert.equal(r.solAfter, BigInt(RESERVE));
});

test("one buy: one lamport short of fee + rent + reserve is refused", () => {
  const need = BigInt(FEE + STOCK_RENT + RESERVE);
  const r = checkBuy({ solLamports: need - 1n, payRaw: 20_000n }, usdgBuy, RESERVE);
  assert.equal(r.ok, false);
  assert.equal(r.ok === false && r.reason, "sol");
});

test("one buy: too little of the pay token is refused before SOL is looked at", () => {
  const r = checkBuy({ solLamports: 10n ** 9n, payRaw: 19_999n }, usdgBuy, RESERVE);
  assert.equal(r.ok === false && r.reason, "pay_token");
  assert.equal(r.payNeeded, 20_000n);
});

test("paying with SOL counts the SOL paid in and the temporary wrapped SOL account", () => {
  const need = 150_000n + BigInt(FEE + STOCK_RENT + WSOL_RENT + RESERVE);
  assert.equal(checkBuy({ solLamports: need, payRaw: 0n }, solBuy, RESERVE).ok, true);
  const short = checkBuy({ solLamports: need - 1n, payRaw: 0n }, solBuy, RESERVE);
  assert.equal(short.ok === false && short.reason, "sol");
  // The wrapped SOL rent comes back: after the buy, the reserve plus that rent remain.
  const ok = checkBuy({ solLamports: need, payRaw: 0n }, solBuy, RESERVE);
  assert.equal(ok.solAfter, BigInt(RESERVE + WSOL_RENT));
});

test("an existing stock account needs no rent", () => {
  const r = checkBuy({ solLamports: BigInt(FEE + RESERVE), payRaw: 20_000n }, { ...usdgBuy, newAccountRent: 0 }, RESERVE);
  assert.equal(r.ok, true);
});

test("a plan: rents and fees add up, the temporary rent counts once", () => {
  const plan = [solBuy, solBuy, solBuy];
  const need = 3n * (150_000n + BigInt(FEE + STOCK_RENT)) + BigInt(WSOL_RENT + RESERVE);
  const r = checkPlan({ solLamports: need, payRaw: 0n }, plan, RESERVE);
  assert.equal(r.ok, true);
  assert.equal(r.solNeeded, need);
  assert.equal(checkPlan({ solLamports: need - 1n, payRaw: 0n }, plan, RESERVE).ok, false);
  const tokens = checkPlan({ solLamports: 10n ** 9n, payRaw: 59_999n }, [usdgBuy, usdgBuy, usdgBuy], RESERVE);
  assert.equal(tokens.ok === false && tokens.reason, "pay_token");
  assert.equal(tokens.payNeeded, 60_000n);
});
