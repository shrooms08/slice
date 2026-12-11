import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { base58Encode } from "./base58.ts";

const require = createRequire(import.meta.url);
const { PublicKey, Keypair } = require("@solana/web3.js") as typeof import("@solana/web3.js");

test("standard vectors", () => {
  assert.equal(base58Encode(new TextEncoder().encode("hello world")), "StV1DL6CwTryKyV");
  assert.equal(base58Encode(new Uint8Array([0, 0, 1])), "112");
  assert.equal(base58Encode(new Uint8Array(32)), "11111111111111111111111111111111");
});

test("matches web3.js for 32-byte keys", () => {
  for (let i = 0; i < 20; i++) {
    const key = Keypair.generate().publicKey;
    assert.equal(base58Encode(key.toBytes()), key.toBase58());
  }
  const usdc = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
  assert.equal(base58Encode(usdc.toBytes()), usdc.toBase58());
});
