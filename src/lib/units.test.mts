// Run with: npm test (Node's built-in test runner; Node 24 runs TypeScript directly).
import { test } from "node:test";
import assert from "node:assert/strict";
import { rawToUi, uiToRaw, usdToUsdcRaw } from "./units.ts";

// NFLXx: Token-2022, 8 decimals, scaled UI multiplier 10 after Netflix's 10-for-1 split.
const NFLXX = { multiplier: 10, decimals: 8 };

test("NFLXx: UI amount to raw divides by the multiplier", () => {
  // 0.9 NFLXx shown in the wallet is 0.09 raw whole tokens = 9,000,000 base units.
  assert.equal(uiToRaw(0.9, NFLXX.multiplier, NFLXX.decimals), 9_000_000n);
  assert.equal(uiToRaw(1, NFLXX.multiplier, NFLXX.decimals), 10_000_000n);
  assert.equal(uiToRaw(2617.7179, NFLXX.multiplier, NFLXX.decimals), 26_177_179_000n);
});

test("NFLXx: raw to UI multiplies by the multiplier", () => {
  assert.equal(rawToUi(9_000_000n, NFLXX.multiplier, NFLXX.decimals), 0.9);
  assert.equal(rawToUi(100_000_000n, NFLXX.multiplier, NFLXX.decimals), 10);
});

test("NFLXx: round trip is stable", () => {
  for (const ui of [0.00000001, 0.12345678, 0.9, 1, 59.84, 2617.7179]) {
    const raw = uiToRaw(ui, NFLXX.multiplier, NFLXX.decimals);
    assert.ok(Math.abs(rawToUi(raw, NFLXX.multiplier, NFLXX.decimals) - ui) <= NFLXX.multiplier / 1e8, `${ui}`);
  }
});

test("uiToRaw rounds up, never down", () => {
  // 0.123456789 UI with multiplier 10 and 8 decimals = 1,234,567.89 raw -> 1,234,568.
  assert.equal(uiToRaw(0.123456789, 10, 8), 1_234_568n);
  // Multiplier 1 behaves like a plain token.
  assert.equal(uiToRaw(1.5, 1, 6), 1_500_000n);
  assert.equal(uiToRaw(0.1, 1, 9), 100_000_000n);
});

test("non-integer dividend multipliers (AAPLx ~1.0038)", () => {
  const m = 1.0038023030588032;
  const raw = uiToRaw(1, m, 8);
  assert.equal(raw, BigInt(Math.ceil(1e8 / m)));
  assert.ok(rawToUi(raw, m, 8) >= 1);
});

test("usdToUsdcRaw", () => {
  assert.equal(usdToUsdcRaw(0.1), 100_000n);
  assert.equal(usdToUsdcRaw(80), 80_000_000n);
  assert.equal(usdToUsdcRaw(26.9372), 26_937_200n);
  assert.equal(usdToUsdcRaw(0.0000001), 1n); // rounds up to one micro-USDC
});

test("rejects bad input", () => {
  assert.throws(() => uiToRaw(1, 0, 8), RangeError);
  assert.throws(() => uiToRaw(-1, 1, 8), RangeError);
  assert.throws(() => uiToRaw(Number.NaN, 1, 8), RangeError);
  assert.throws(() => rawToUi(1n, 1, 1.5), RangeError);
});
