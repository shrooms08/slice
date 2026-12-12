import { test } from "node:test";
import assert from "node:assert/strict";
import { jupiterSellUrl, USDC_MINT } from "./jupiter-link.ts";

test("sell link opens Jupiter with the stock as input and USDC as output", () => {
  const url = new URL(jupiterSellUrl("TTWofwAge91oFhZs7kpQdyrVRkmevgM88xijGvQFbKo"));
  assert.equal(url.origin + url.pathname, "https://jup.ag/swap");
  assert.equal(url.searchParams.get("sell"), "TTWofwAge91oFhZs7kpQdyrVRkmevgM88xijGvQFbKo");
  assert.equal(url.searchParams.get("buy"), USDC_MINT);
});
