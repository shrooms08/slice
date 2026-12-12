import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { emptyStateMessage, listableTokens, LIVE_MIN_TOKEN_VALUE_USD, minTokenValueUsd, SWAP_MARGIN_MAX } from "./checkout-tokens.ts";
import { TEST_PRICE_USD } from "./payment.ts";

const ADDRESS = "GfR6xQmk7vUaVQ2u9tDqZ5bJ8yW3nLpE4sRcHhKfYvKK";

test("test mode floor: the test charge plus the swap margin; live floor stays $0.50", () => {
  assert.equal(minTokenValueUsd(TEST_PRICE_USD), TEST_PRICE_USD * 1.02);
  assert.ok(Math.abs(minTokenValueUsd(0.02) - 0.0204) < 1e-12);
  assert.equal(minTokenValueUsd(null), LIVE_MIN_TOKEN_VALUE_USD);
  assert.equal(LIVE_MIN_TOKEN_VALUE_USD, 0.5);
});

test("the swap margin matches MAX_OVERPAY in the payment builder", () => {
  const source = readFileSync(new URL("./server/pay.ts", import.meta.url), "utf8");
  const match = source.match(/const MAX_OVERPAY = ([\d.]+);/);
  assert.ok(match, "MAX_OVERPAY found in src/lib/server/pay.ts");
  assert.equal(Number(match[1]), SWAP_MARGIN_MAX);
});

test("a wallet with $0.10 of one priced token: listed in test mode, hidden outside it", () => {
  const wallet = [{ symbol: "BONK", value: { usd: 0.1 } }];
  assert.deepEqual(listableTokens(wallet, minTokenValueUsd(TEST_PRICE_USD)), wallet);
  assert.deepEqual(listableTokens(wallet, minTokenValueUsd(null)), []);
});

test("test mode: a token just under the charge plus margin is not listed, one at it is", () => {
  const floor = minTokenValueUsd(TEST_PRICE_USD);
  assert.equal(listableTokens([{ value: { usd: 0.02 } }], floor).length, 0);
  assert.equal(listableTokens([{ value: { usd: 0.0204 } }], floor).length, 1);
});

test("a wallet with nothing: the empty state names the wallet, the charge and the SOL figures", () => {
  // Nothing to list.
  assert.deepEqual(listableTokens([], minTokenValueUsd(TEST_PRICE_USD)), []);
  const text = emptyStateMessage({
    address: ADDRESS,
    charge: { value: TEST_PRICE_USD, currency: "USD" },
    solLamports: 400_000,
    requirementLamports: 2_094_400,
  });
  assert.equal(text, "This wallet (GfR6...YvKK) needs about $0.02 of any token, plus about 0.0021 SOL for network fees. It holds 0.0004 SOL.");
});

test("empty state figures: the requirement rounds up, the balance rounds down, tiny balances keep their digits", () => {
  const base = { address: ADDRESS, charge: { value: 0.02, currency: "USD" as const }, requirementLamports: 2_000_001 };
  assert.match(emptyStateMessage({ ...base, solLamports: 0 }), /about 0\.0021 SOL for network fees\. It holds 0 SOL\.$/);
  assert.match(emptyStateMessage({ ...base, solLamports: 12_345 }), /It holds 0\.000012 SOL\.$/);
  assert.match(emptyStateMessage({ ...base, charge: { value: 10, currency: "EUR" }, solLamports: 1_000_000_000 }), /needs about €10 of any token.*It holds 1 SOL\.$/);
});
