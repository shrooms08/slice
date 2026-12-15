#!/usr/bin/env node
// Creates Slice's own address lookup table, once. It holds the accounts every payment references
// that Jupiter's lookup tables do not (Slice's USDC account, Jupiter's event authority, the System
// program, ...), so payment transactions load them for 1 byte each instead of 32: SOL payments
// about 28 bytes smaller, token payments about 58. See src/lib/slice-lookup-table.ts.
//
//   npm run alt:create -- --dry-run   prints what the table would hold and cost; sends nothing
//   npm run alt:create                creates it (one transaction from the Slice wallet, which pays
//                                     the rent, about 0.0013 SOL) and prints its address
//
// Then set SLICE_LOOKUP_TABLE_ADDRESS to the printed address in .env and in the server variables
// of both Vercel projects, and redeploy. The payment builder uses the table only when it makes a
// transaction smaller. The Slice wallet stays the table's authority (it can be extended later).
// Refuses to run when SLICE_LOOKUP_TABLE_ADDRESS is already set. Never prints secret values.
import { AddressLookupTableProgram, PublicKey, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { connection, fail, loadEnv, requireEnv, requireRpcUrl, sliceKeypair, solscanTx } from "./lib/common.mjs";
import { ASSOCIATED_TOKEN_PROGRAM_ID, buildAndSign, sendAndConfirm, TOKEN_PROGRAM_ID, USDC_MINT } from "../src/lib/orders/onchain.ts";
import { sliceTableAddresses } from "../src/lib/slice-lookup-table.ts";
import { LAMPORTS_PER_SIGNATURE, PRIORITY_FEE_CAP_LAMPORTS } from "../src/lib/fee-requirement.ts";

const dryRun = process.argv.includes("--dry-run");
loadEnv();
requireEnv(dryRun ? ["SLICE_WALLET_ADDRESS"] : ["SLICE_WALLET_ADDRESS", "SLICE_WALLET_SECRET"]);
requireRpcUrl();
const conn = connection();
const wallet = new PublicKey(process.env.SLICE_WALLET_ADDRESS.trim());

const existing = process.env.SLICE_LOOKUP_TABLE_ADDRESS?.trim();
if (existing) {
  const table = await conn.getAddressLookupTable(new PublicKey(existing)).catch(() => ({ value: null }));
  fail(
    table.value
      ? `SLICE_LOOKUP_TABLE_ADDRESS is already set (${existing}, ${table.value.state.addresses.length} addresses, ${table.value.isActive() ? "active" : "NOT active"}). Nothing was done.`
      : `SLICE_LOOKUP_TABLE_ADDRESS is set (${existing}) but no lookup table was found there. Remove it from .env to create a new one. Nothing was done.`,
  );
}

const [sliceUsdc] = PublicKey.findProgramAddressSync([wallet.toBuffer(), TOKEN_PROGRAM_ID.toBuffer(), USDC_MINT.toBuffer()], ASSOCIATED_TOKEN_PROGRAM_ID);
const addresses = sliceTableAddresses(wallet.toBase58(), sliceUsdc.toBase58()).map((a) => new PublicKey(a));
// A lookup table account: 56-byte header plus 32 bytes per address.
const rent = await conn.getMinimumBalanceForRentExemption(56 + 32 * addresses.length);
const fee = LAMPORTS_PER_SIGNATURE + PRIORITY_FEE_CAP_LAMPORTS;
const sol = (l) => (Number(l) / 1e9).toLocaleString("en-US", { maximumFractionDigits: 9 });

console.log(`Slice lookup table: ${addresses.length} addresses, authority and payer ${wallet.toBase58()}`);
for (const a of addresses) console.log(`  ${a.toBase58()}`);
console.log(`Cost: ${sol(rent)} SOL rent (kept in the table account) + at most ${sol(fee)} SOL fee.`);

const balance = await conn.getBalance(wallet, "confirmed");
if (balance < rent + fee) fail(`The Slice wallet holds ${sol(balance)} SOL; creating the table needs ${sol(rent + fee)} SOL. Nothing was done.`);

const recentSlot = await conn.getSlot("finalized");
const [create, table] = AddressLookupTableProgram.createLookupTable({ authority: wallet, payer: wallet, recentSlot });
const extend = AddressLookupTableProgram.extendLookupTable({ lookupTable: table, authority: wallet, payer: wallet, addresses });

if (dryRun) {
  // The same transaction, unsigned, simulated without signature verification.
  const { blockhash } = await conn.getLatestBlockhash("confirmed");
  const probe = new VersionedTransaction(new TransactionMessage({ payerKey: wallet, recentBlockhash: blockhash, instructions: [create, extend] }).compileToV0Message());
  const sim = await conn.simulateTransaction(probe, { sigVerify: false, commitment: "confirmed" });
  console.log(`Simulation of the create transaction (${probe.serialize().length} bytes, unsigned): ${sim.value.err ? `FAILED ${JSON.stringify(sim.value.err)}` : `OK, ${sim.value.unitsConsumed} compute units`}`);
  console.log("Dry run: nothing was signed or sent.");
  process.exit(0);
}

const signer = sliceKeypair();
const signed = await buildAndSign(conn, signer, [create, extend]);
if ("simulationError" in signed) fail(`The transaction failed in simulation: ${signed.simulationError}. Nothing was sent.`);
console.log(`Sending ${signed.signature}…`);
const outcome = await sendAndConfirm(conn, signed, (line) => console.log(`  ${line}`));
if (outcome.status !== "confirmed") fail(`The table was not created (${outcome.status}${outcome.error ? `: ${outcome.error}` : ""}). ${solscanTx(signed.signature)}`);

// A new table can be used from the slot after it was extended: wait until it reads back complete.
let ready = false;
for (let i = 0; i < 20 && !ready; i++) {
  await new Promise((r) => setTimeout(r, 1_500));
  const read = await conn.getAddressLookupTable(table, { commitment: "confirmed" });
  ready = !!read.value && read.value.isActive() && read.value.state.addresses.length === addresses.length;
}
console.log(`\nCreated: ${solscanTx(signed.signature)}`);
console.log(`Lookup table address: ${table.toBase58()}${ready ? "" : " (not readable yet; check again in a minute)"}`);
console.log(`\nNext: add SLICE_LOOKUP_TABLE_ADDRESS=${table.toBase58()} to .env and to the server variables of both Vercel projects, then redeploy.`);
