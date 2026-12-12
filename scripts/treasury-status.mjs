#!/usr/bin/env node
// Prints the Slice wallet's public address, its SOL and USDC, and its balance of every catalogue
// stock token. Lists the unfunded tokens (zero balance), the exact treasury:buy command that would
// fund each at the test amount, and the SOL and USDC those buys need, including account rent.
// Read-only: buys nothing, signs nothing. No secrets: uses only SLICE_WALLET_ADDRESS.
//   npm run treasury:status
//   npm run treasury:status -- --amount 2      (test amount in USDC per token; default 1)
import { PublicKey } from "@solana/web3.js";
import { CATALOGUE } from "../src/lib/catalogue.ts";
import { LAMPORTS_PER_SIGNATURE, PRIORITY_FEE_CAP_LAMPORTS, SAFETY_MARGIN_LAMPORTS } from "../src/lib/fee-requirement.ts";
import { ata, readMint, TOKEN_PROGRAM_ID, tokenBalanceRaw, USDC_MINT } from "../src/lib/orders/onchain.ts";
import { connection, fail, loadEnv, requireEnv } from "./lib/common.mjs";

const amountArg = process.argv.indexOf("--amount");
const testUsdc = amountArg > -1 ? process.argv[amountArg + 1] : "1";
if (!/^\d+(\.\d{1,6})?$/.test(testUsdc ?? "") || Number(testUsdc) <= 0) fail(`Invalid --amount "${testUsdc}".`);

loadEnv();
requireEnv(["SLICE_WALLET_ADDRESS"]);
const conn = connection();
const wallet = new PublicKey(process.env.SLICE_WALLET_ADDRESS.trim());
const sol = (lamports) => (lamports / 1e9).toLocaleString("en-US", { maximumFractionDigits: 9 });

const lamports = await conn.getBalance(wallet, "confirmed");
const usdcRaw = await tokenBalanceRaw(conn, ata(wallet, USDC_MINT, TOKEN_PROGRAM_ID));
console.log(`Slice wallet: ${wallet.toBase58()}`);
console.log(`SOL:   ${sol(lamports)}`);
console.log(`USDC:  ${(Number(usdcRaw) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 6 })}`);
console.log("");

// One row per stock token (two items could share a mint; each mint is funded once).
const seen = new Set();
const unfunded = [];
for (const item of CATALOGUE) {
  if (seen.has(item.stock.solanaMint)) continue;
  seen.add(item.stock.solanaMint);
  const mint = await readMint(conn, new PublicKey(item.stock.solanaMint));
  const account = ata(wallet, mint.mint, mint.tokenProgram);
  const raw = await tokenBalanceRaw(conn, account);
  const ui = (Number(raw) * mint.uiMultiplier) / 10 ** mint.decimals;
  const funded = raw > 0n;
  console.log(
    `${funded ? "funded  " : "UNFUNDED"}  ${item.stock.symbol.padEnd(6)} ${ui.toLocaleString("en-US", { maximumFractionDigits: mint.decimals }).padStart(14)}  ` +
      `${item.stock.company} stock, for ${item.name} cashback (${item.id})`,
  );
  if (!funded) {
    const hasAccount = !!(await conn.getAccountInfo(account, "confirmed"));
    const rent = hasAccount ? 0 : await conn.getMinimumBalanceForRentExemption(mint.tokenAccountSize);
    unfunded.push({ item, rent });
  }
}

console.log("");
if (unfunded.length === 0) {
  console.log("Every catalogue stock token is funded.");
  process.exit(0);
}

// SOL for the buys: per swap, the base fee and the priority fee cap, plus rent for the stock
// account the swap creates. Once: the wallet's own rent-exempt minimum and the safety margin,
// which treasury:buy also requires to stay in the wallet.
const perSwapFee = LAMPORTS_PER_SIGNATURE + PRIORITY_FEE_CAP_LAMPORTS;
const fees = perSwapFee * unfunded.length;
const rent = unfunded.reduce((sum, u) => sum + u.rent, 0);
const keep = (await conn.getMinimumBalanceForRentExemption(0)) + SAFETY_MARGIN_LAMPORTS;
const solNeeded = fees + rent + keep;
const usdcNeeded = Number(testUsdc) * unfunded.length;

console.log(`${unfunded.length} unfunded token${unfunded.length === 1 ? "" : "s"}. To fund each with ${testUsdc} USDC (each command signs and sends a real swap):`);
for (const { item } of unfunded) console.log(`  npm run treasury:buy -- ${item.id} ${testUsdc} --yes`);
console.log("");
console.log(`USDC needed: ${usdcNeeded.toLocaleString("en-US", { maximumFractionDigits: 6 })} (wallet holds ${(Number(usdcRaw) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 6 })})`);
console.log(`SOL needed:  ${sol(solNeeded)} total`);
console.log(`  network fees  ${sol(fees)}  (${unfunded.length} swaps x ${sol(perSwapFee)}: base fee + priority fee cap)`);
console.log(`  account rent  ${sol(rent)}  (${unfunded.filter((u) => u.rent > 0).length} new stock token accounts)`);
console.log(`  kept in wallet ${sol(keep)}  (rent-exempt minimum + safety margin)`);
console.log(`  wallet holds  ${sol(lamports)}${lamports >= solNeeded ? "" : `  -> short by ${sol(solNeeded - lamports)}`}`);
