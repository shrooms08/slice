#!/usr/bin/env node
// Swaps USDC from the Slice wallet into an item's stock token through Jupiter, to fund cashback.
// SENDS A REAL TRANSACTION signed by the Slice wallet. Refuses to run without --yes.
//   npm run treasury:buy -- <item> <usdc-amount> --yes
//   e.g. npm run treasury:buy -- gta-6 5 --yes      (buys about $5 of Take-Two stock)
import { AddressLookupTableAccount, PublicKey, TransactionInstruction } from "@solana/web3.js";
import { CATALOGUE, findItem } from "../src/lib/catalogue.ts";
import {
  ata,
  buildAndSign,
  readMint,
  sendAndConfirm,
  TOKEN_PROGRAM_ID,
  tokenBalanceRaw,
  USDC_MINT,
  walletRequirement,
} from "../src/lib/orders/onchain.ts";
import { connection, fail, loadEnv, requireEnv, sliceKeypair, solscanTx } from "./lib/common.mjs";

const args = process.argv.slice(2).filter((a) => a !== "--yes");
const confirmed = process.argv.includes("--yes");
const [itemId, usdcText] = args;
const usage = `Usage: npm run treasury:buy -- <item> <usdc-amount> --yes   (items: ${CATALOGUE.map((i) => i.id).join(", ")})`;
if (!itemId || !usdcText) fail(usage);
const item = findItem(itemId);
if (!item) fail(`Unknown item "${itemId}". ${usage}`);
if (!/^\d+(\.\d{1,6})?$/.test(usdcText) || Number(usdcText) <= 0) fail(`Invalid USDC amount "${usdcText}".`);
if (!confirmed) {
  fail(`This swaps ${usdcText} USDC from the Slice wallet into ${item.stock.symbol} (${item.stock.company} stock) on mainnet.\nRe-run with --yes to do it. Nothing was done.`);
}

loadEnv();
requireEnv(["SLICE_WALLET_SECRET", "SLICE_WALLET_ADDRESS", "NEXT_PUBLIC_SOLANA_RPC_URL"]);
const conn = connection();
const slice = sliceKeypair();
const [whole, frac = ""] = usdcText.split(".");
const amount = BigInt(whole) * 1_000_000n + BigInt(frac.padEnd(6, "0") || "0");

const mint = await readMint(conn, new PublicKey(item.stock.solanaMint));
const usdc = await tokenBalanceRaw(conn, ata(slice.publicKey, USDC_MINT, TOKEN_PROGRAM_ID));
if (usdc < amount) fail(`The Slice wallet holds ${Number(usdc) / 1e6} USDC, less than ${usdcText}. Nothing was done.`);
const stockAccount = ata(slice.publicKey, mint.mint, mint.tokenProgram);
const stockBefore = await tokenBalanceRaw(conn, stockAccount);
const needsStockAccount = !(await conn.getAccountInfo(stockAccount, "confirmed"));
const sol = await conn.getBalance(slice.publicKey, "confirmed");
const requirement = await walletRequirement(conn, needsStockAccount ? [mint.tokenAccountSize] : []);
if (sol < requirement) {
  fail(`The Slice wallet holds ${sol / 1e9} SOL; this swap needs about ${requirement / 1e9} SOL for fees and rent. Nothing was done.`);
}

// Jupiter Swap API V2 /build (ExactIn). The swap output goes to the Slice wallet's own account.
const key = process.env.JUPITER_API_KEY?.trim();
const query = new URLSearchParams({
  inputMint: USDC_MINT.toBase58(),
  outputMint: mint.mint.toBase58(),
  amount: amount.toString(),
  taker: slice.publicKey.toBase58(),
  slippageBps: "100",
  computeUnitPricePercentile: "veryHigh",
});
const res = await fetch(`https://api.jup.ag/swap/v2/build?${query}`, { headers: key ? { "x-api-key": key } : {} });
const build = await res.json();
if (!res.ok) fail(`Jupiter could not route this swap: ${JSON.stringify(build).slice(0, 200)}. Nothing was done.`);

const toIx = (ix) =>
  new TransactionInstruction({
    programId: new PublicKey(ix.programId),
    keys: ix.accounts.map((a) => ({ pubkey: new PublicKey(a.pubkey), isSigner: a.isSigner, isWritable: a.isWritable })),
    data: Buffer.from(ix.data, "base64"),
  });
const alts = Object.entries(build.addressesByLookupTableAddress ?? {}).map(
  ([k, addresses]) =>
    new AddressLookupTableAccount({
      key: new PublicKey(k),
      state: { deactivationSlot: BigInt("18446744073709551615"), lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, addresses: addresses.map((a) => new PublicKey(a)) },
    }),
);
let jupiterPrice = 0;
for (const ix of build.computeBudgetInstructions ?? []) {
  const d = Buffer.from(ix.data, "base64");
  if (d[0] === 3) jupiterPrice = Number(d.readBigUInt64LE(1));
}
const instructions = [
  ...build.setupInstructions.map(toIx),
  toIx(build.swapInstruction),
  ...(build.cleanupInstruction ? [toIx(build.cleanupInstruction)] : []),
  ...build.otherInstructions.map(toIx),
];
const expectedUi = (Number(build.outAmount) * mint.uiMultiplier) / 10 ** mint.decimals;
console.log(`Swapping ${usdcText} USDC for about ${expectedUi} ${item.stock.symbol} (minimum ${(Number(build.otherAmountThreshold) * mint.uiMultiplier) / 10 ** mint.decimals}).`);

const signed = await buildAndSign(conn, slice, instructions, { priceSuggestions: [jupiterPrice], alts });
if ("simulationError" in signed) fail(`The swap failed in simulation: ${signed.simulationError}. Nothing was sent.`);
console.log(`Priority fee ${signed.priorityFeeLamports} lamports. Sending ${signed.signature}…`);
const outcome = await sendAndConfirm(conn, signed, (line) => console.log(`  ${line}`));
if (outcome.status !== "confirmed") fail(`The swap did not complete (${outcome.status}${outcome.error ? `: ${outcome.error}` : ""}). ${solscanTx(signed.signature)}`);
const stockAfter = await tokenBalanceRaw(conn, stockAccount);
console.log(`Done: +${(Number(stockAfter - stockBefore) * mint.uiMultiplier) / 10 ** mint.decimals} ${item.stock.symbol}. ${solscanTx(signed.signature)}`);
