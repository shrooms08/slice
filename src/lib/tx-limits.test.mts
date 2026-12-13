import { test } from "node:test";
import assert from "node:assert/strict";
import { ComputeBudgetProgram, Keypair, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { memoFor } from "./payment-verdict.ts";
import { newReferenceId } from "./reference-id.ts";
import {
  computeUnitLimitFor,
  CU_LIMIT_MAX,
  loadedAccountsDataLimitFor,
  loadedAccountsDataSizeLimitData,
  MAX_LOADED_ACCOUNTS_DATA_BYTES,
  MAX_TX_BYTES,
  MEMO_BYTES,
  REFERENCE_ID_LENGTH,
  SAFE_TX_BYTES,
  withinSafeSize,
} from "./tx-limits.ts";

const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const TOKEN_PROGRAM = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ATA_PROGRAM = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const SYSTEM = new PublicKey("11111111111111111111111111111111");

test("the payment memo is a fixed 22 bytes: no rate or boost data in the transaction", () => {
  assert.equal(MEMO_BYTES, 22);
  for (let i = 0; i < 200; i++) {
    const id = newReferenceId();
    assert.equal(id.length, REFERENCE_ID_LENGTH);
    assert.equal(Buffer.byteLength(memoFor(id), "utf8"), MEMO_BYTES, `memo for ${id}`);
  }
});

test("size threshold keeps clear headroom under Solana's 1232-byte limit", () => {
  assert.equal(MAX_TX_BYTES, 1232);
  assert.ok(MAX_TX_BYTES - SAFE_TX_BYTES >= 200, "at least 200 bytes for wallet-added instructions");
  assert.equal(withinSafeSize(SAFE_TX_BYTES), true);
  assert.equal(withinSafeSize(SAFE_TX_BYTES + 1), false);
  assert.equal(withinSafeSize(1200), false, "a near-limit transaction is refused");
});

test("the largest direct payment (create Slice's account + USDC transfer + memo + budget) stays within the safe size", () => {
  const payer = Keypair.generate().publicKey;
  const k = () => Keypair.generate().publicKey;
  const ixs = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 50_000 }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 100_000 }),
    new TransactionInstruction({ programId: ComputeBudgetProgram.programId, keys: [], data: Buffer.from(loadedAccountsDataSizeLimitData(2_500_000)) }),
    new TransactionInstruction({ programId: ATA_PROGRAM, data: Buffer.from([1]), keys: [payer, k(), k(), k(), SYSTEM, TOKEN_PROGRAM].map((pubkey, i) => ({ pubkey, isSigner: i === 0, isWritable: i < 2 })) }),
    new TransactionInstruction({ programId: TOKEN_PROGRAM, data: Buffer.alloc(10, 12), keys: [k(), k(), k(), payer].map((pubkey, i) => ({ pubkey, isSigner: i === 3, isWritable: i !== 1 && i !== 3 })) }),
    new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [], data: Buffer.from(memoFor(newReferenceId()), "utf8") }),
  ];
  const tx = new VersionedTransaction(new TransactionMessage({ payerKey: payer, recentBlockhash: k().toBase58(), instructions: ixs }).compileToV0Message());
  const bytes = tx.serialize().length;
  assert.ok(withinSafeSize(bytes), `${bytes} bytes`);
  assert.equal(tx.message.header.numRequiredSignatures, 1, "the payer is the only signer");
  assert.ok(tx.message.staticAccountKeys[0].equals(payer), "the payer pays the fee");
});

test("compute unit limit: simulated units + 20% + 1,000 + wallet headroom, capped", () => {
  assert.equal(computeUnitLimitFor(100_000), 151_000);
  assert.equal(computeUnitLimitFor(9_864), 42_837);
  assert.equal(computeUnitLimitFor(0), CU_LIMIT_MAX);
  assert.equal(computeUnitLimitFor(1_300_000), CU_LIMIT_MAX);
});

test("loaded account data limit: simulated bytes + 25% + 2 MiB, capped at 64 MiB, encoded as ComputeBudget 4", () => {
  assert.equal(loadedAccountsDataLimitFor(6_028_342), Math.ceil(6_028_342 * 1.25) + 2 * 1024 * 1024);
  assert.equal(loadedAccountsDataLimitFor(undefined), MAX_LOADED_ACCOUNTS_DATA_BYTES);
  assert.equal(loadedAccountsDataLimitFor(60 * 1024 * 1024), MAX_LOADED_ACCOUNTS_DATA_BYTES);
  assert.deepEqual([...loadedAccountsDataSizeLimitData(0x01020304)], [4, 4, 3, 2, 1]);
});
