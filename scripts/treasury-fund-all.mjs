#!/usr/bin/env node
// Funds every unfunded catalogue stock token (zero balance in the Slice wallet) with a small
// dollar amount each, one buy at a time.
//   npm run treasury:fund-all                              plan only: what it would buy, totals needed vs held
//   npm run treasury:fund-all -- --pay usdg --yes          buys $0.02 of each, paid with USDG
//   npm run treasury:fund-all -- 0.05 --pay sol --yes      $0.05 of each, paid with SOL
//   npm run treasury:fund-all -- --pay usdg --simulate     builds and simulates every buy, signs nothing
// With --yes it first checks the whole plan is affordable, then SENDS REAL TRANSACTIONS signed by
// the Slice wallet. A buy with no route, or that fails, is retried once with SOL; then it goes on.
import { PublicKey } from "@solana/web3.js";
import { CATALOGUE } from "../src/lib/catalogue.ts";
import { tokenBalanceRaw, ata, readMint } from "../src/lib/orders/onchain.ts";
import { checkPlan, DEFAULT_FUND_USD, PAY_WITH, parsePay, parseUsd } from "../src/lib/treasury-plan.ts";
import { connection, fail, loadEnv, requireEnv, requireRpcUrl, sliceKeypair, solscanTx } from "./lib/common.mjs";
import { buyStock, estimateBuy, payBalance, payToken, payUi, reserveLamports, sol, usd } from "./lib/treasury.mjs";

const argv = process.argv.slice(2);
const payIndex = argv.indexOf("--pay");
const payArg = payIndex > -1 ? argv[payIndex + 1] : undefined;
const [usdText] = argv.filter((a, i) => !a.startsWith("--") && !(payIndex > -1 && i === payIndex + 1));
const dollars = usdText === undefined ? DEFAULT_FUND_USD : parseUsd(usdText);
if (dollars === null) fail(`Invalid dollar amount "${usdText}". Usage: npm run treasury:fund-all -- [usd-per-token] [--pay ${PAY_WITH.join("|")}] [--yes]`);
const pay = parsePay(payArg);
if (!pay) fail(`Unknown --pay "${payArg}". Use ${PAY_WITH.join(", ")}.`);
const simulate = argv.includes("--simulate");
const go = argv.includes("--yes") && !simulate;

loadEnv();
requireEnv(go ? ["SLICE_WALLET_SECRET", "SLICE_WALLET_ADDRESS", "COINGECKO_API_KEY"] : ["SLICE_WALLET_ADDRESS", "COINGECKO_API_KEY"]);
if (go) requireRpcUrl(); // sending needs a set RPC URL; plans and simulations may use public mainnet
const conn = connection();
const signer = go ? sliceKeypair() : null;
const wallet = signer ? signer.publicKey : new PublicKey(process.env.SLICE_WALLET_ADDRESS.trim());

let token;
try {
  token = await payToken(conn, pay);
} catch (e) {
  fail(`${e.message} Nothing was done.`);
}

// Unfunded: the wallet holds none of the stock token. Each mint once.
const unfunded = [];
const seen = new Set();
for (const item of CATALOGUE) {
  if (seen.has(item.stock.solanaMint)) continue;
  seen.add(item.stock.solanaMint);
  const mint = await readMint(conn, new PublicKey(item.stock.solanaMint));
  if ((await tokenBalanceRaw(conn, ata(wallet, mint.mint, mint.tokenProgram))) === 0n) unfunded.push(item);
}
if (unfunded.length === 0) {
  console.log("Every catalogue stock token is already funded. Nothing to do.");
  process.exit(0);
}

const estimates = [];
for (const item of unfunded) estimates.push(await estimateBuy(conn, wallet, item, token, dollars));
const reserve = await reserveLamports(conn);
const funds = { solLamports: BigInt(await conn.getBalance(wallet, "confirmed")), payRaw: await payBalance(conn, wallet, token) };
const plan = checkPlan(funds, estimates.map((e) => e.cost), reserve);
const rent = estimates.reduce((s, e) => s + e.cost.newAccountRent, 0);
const fees = estimates.reduce((s, e) => s + e.cost.feeLamports, 0);
const temp = Math.max(0, ...estimates.map((e) => e.cost.tempAccountRent));

console.log(`Plan: buy ${usd(dollars)} of each of ${unfunded.length} unfunded stock token${unfunded.length === 1 ? "" : "s"}, paid with ${token.label}${token.isSol ? ` at $${token.priceUsd}` : ""}.`);
for (const e of estimates) console.log(`  ${e.item.stock.symbol.padEnd(7)} ${e.item.stock.company} stock (${e.item.id}): ${payUi(e.payRaw, token)} ${token.label}`);
console.log("");
if (!token.isSol) console.log(`${token.label} needed: ${payUi(plan.payNeeded, token)}   held: ${payUi(funds.payRaw, token)}${plan.payNeeded > funds.payRaw ? "   SHORT" : ""}`);
console.log(`SOL needed:  ${sol(plan.solNeeded)}   held: ${sol(funds.solLamports)}${plan.solNeeded > funds.solLamports ? `   SHORT by ${sol(plan.solNeeded - funds.solLamports)}` : ""}`);
console.log(
  `  ${token.isSol ? `SOL paid in ${sol(estimates.reduce((s, e) => s + e.payRaw, 0n))}, ` : ""}fees ${sol(fees)} (priority fee cap), new account rent ${sol(rent)}, ` +
    `temporary wrapped SOL ${sol(temp)} (refunded), kept in wallet ${sol(reserve)}`,
);
console.log(`  SOL left after the plan: about ${sol(plan.solAfter)}`);

if (simulate) {
  // Every buy built by Jupiter and simulated against the current chain state; nothing is signed.
  // A token with no route or a failed simulation is tried with SOL, as --yes would.
  console.log(`\nSimulating each buy with ${token.label} (nothing is signed or sent):`);
  let solToken = null;
  let routed = 0;
  for (const item of unfunded) {
    const r = await buyStock({ conn, wallet, item, token, dollars, mode: "simulate" });
    let line = `  ${item.stock.symbol.padEnd(7)} ${token.label}: ${r.status === "simulated" ? `OK, about ${r.outUi} ${item.stock.symbol}, ${r.units} CU` : `${r.status}: ${r.message}`}`;
    if (r.status === "simulated") routed++;
    else if (!token.isSol) {
      solToken ??= await payToken(conn, "sol");
      const s2 = await buyStock({ conn, wallet, item, token: solToken, dollars, mode: "simulate" });
      line += `\n          SOL fallback: ${s2.status === "simulated" ? `OK, about ${s2.outUi} ${item.stock.symbol}, ${s2.units} CU` : `${s2.status}: ${s2.message}`}`;
    }
    console.log(line);
  }
  console.log(`\n${routed} of ${unfunded.length} buys route and simulate with ${token.label}. Nothing was signed or sent.`);
  process.exit(0);
}
if (!go) {
  console.log(`\nPlan only. Nothing was done. To run it: npm run treasury:fund-all -- ${dollars === DEFAULT_FUND_USD ? "" : `${dollars} `}--pay ${pay} --yes`);
  process.exit(0);
}
if (!plan.ok) {
  fail(
    plan.reason === "pay_token"
      ? `\nThe Slice wallet holds too little ${token.label} for the whole plan. Nothing was done.`
      : `\nThe Slice wallet holds too little SOL for the whole plan (fees, new account rent, temporary wrapped SOL and the kept reserve). Nothing was done.`,
  );
}

console.log("\nThe plan is affordable. Buying one at a time.");
let solToken = null;
const results = [];
for (const item of unfunded) {
  console.log(`\n${item.stock.symbol} (${item.id}) with ${token.label}:`);
  let r = await buyStock({ conn, wallet, signer, item, token, dollars, mode: "send", log: (l) => console.log(`  ${l}`) });
  let paidWith = token.label;
  // A buy that never broadcast (no route, failed simulation, refused) is retried once with SOL.
  // One that was sent but did not confirm is not retried: it may still land.
  if (r.status !== "sent" && !token.isSol && !r.signature) {
    console.log(`  ${r.message}`);
    console.log(`  Retrying once with SOL.`);
    solToken ??= await payToken(conn, "sol");
    r = await buyStock({ conn, wallet, signer, item, token: solToken, dollars, mode: "send", log: (l) => console.log(`  ${l}`) });
    paidWith = "SOL";
  }
  console.log(`  ${r.status === "sent" ? `Funded: ${r.message}. ${solscanTx(r.signature)}` : `Failed: ${r.message}${r.signature ? ` ${solscanTx(r.signature)}` : ""}`}`);
  results.push({ item, ok: r.status === "sent", paidWith, spent: r.spent, message: r.message });
}

const ok = results.filter((r) => r.ok);
const bad = results.filter((r) => !r.ok);
console.log(`\nSummary: ${ok.length} funded, ${bad.length} failed.`);
for (const r of ok) console.log(`  funded  ${r.item.stock.symbol.padEnd(7)} paid with ${r.spent}`);
for (const r of bad) console.log(`  FAILED  ${r.item.stock.symbol.padEnd(7)} last tried with ${r.paidWith}: ${r.message}`);
process.exit(bad.length ? 1 : 0);
