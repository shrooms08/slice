#!/usr/bin/env node
// Prints the Slice wallet's public address, its SOL, USDC and USDG, and its balance of every
// catalogue stock token. Lists the unfunded tokens (zero balance), the one command that funds
// them all, the single-token commands, and the SOL and token totals needed against what the
// wallet holds. Read-only: buys nothing, signs nothing. No secrets: uses only SLICE_WALLET_ADDRESS.
//   npm run treasury:status
//   npm run treasury:status -- --amount 0.05      (dollars per token; default 0.02)
import { PublicKey } from "@solana/web3.js";
import { CATALOGUE } from "../src/lib/catalogue.ts";
import { ata, readMint, tokenBalanceRaw } from "../src/lib/orders/onchain.ts";
import { checkPlan, DEFAULT_FUND_USD, parseUsd } from "../src/lib/treasury-plan.ts";
import { connection, fail, loadEnv, requireEnv } from "./lib/common.mjs";
import { estimateBuy, payBalance, payToken, payUi, reserveLamports, sol, usd } from "./lib/treasury.mjs";

const amountArg = process.argv.indexOf("--amount");
const dollars = amountArg > -1 ? parseUsd(process.argv[amountArg + 1]) : DEFAULT_FUND_USD;
if (dollars === null) fail(`Invalid --amount "${process.argv[amountArg + 1]}".`);

loadEnv();
requireEnv(["SLICE_WALLET_ADDRESS", "COINGECKO_API_KEY"]);
const conn = connection();
const wallet = new PublicKey(process.env.SLICE_WALLET_ADDRESS.trim());

// Pay tokens: USDC, USDG (mint checked against CoinGecko's Global Dollar contract) and SOL.
const tokens = {};
for (const pay of ["usdc", "usdg", "sol"]) {
  try {
    tokens[pay] = await payToken(conn, pay);
  } catch (e) {
    console.log(`(${pay.toUpperCase()} unavailable: ${e.message})`);
  }
}
const lamports = BigInt(await conn.getBalance(wallet, "confirmed"));
const held = {};
for (const [pay, token] of Object.entries(tokens)) held[pay] = await payBalance(conn, wallet, token);

console.log(`Slice wallet: ${wallet.toBase58()}`);
console.log(`SOL:   ${sol(lamports)}`);
if (tokens.usdc) console.log(`USDC:  ${payUi(held.usdc, tokens.usdc)}`);
if (tokens.usdg) console.log(`USDG:  ${payUi(held.usdg, tokens.usdg)}  (Global Dollar, ${tokens.usdg.mint.toBase58()})`);
console.log("");

// One row per stock token (two items could share a mint; each mint is funded once).
const seen = new Set();
const unfunded = [];
for (const item of CATALOGUE) {
  if (seen.has(item.stock.solanaMint)) continue;
  seen.add(item.stock.solanaMint);
  const mint = await readMint(conn, new PublicKey(item.stock.solanaMint));
  const raw = await tokenBalanceRaw(conn, ata(wallet, mint.mint, mint.tokenProgram));
  const ui = (Number(raw) * mint.uiMultiplier) / 10 ** mint.decimals;
  const funded = raw > 0n;
  console.log(
    `${funded ? "funded  " : "UNFUNDED"}  ${item.stock.symbol.padEnd(6)} ${ui.toLocaleString("en-US", { maximumFractionDigits: mint.decimals }).padStart(14)}  ` +
      `${item.stock.company} stock, for ${item.name} cashback (${item.id})`,
  );
  if (!funded) unfunded.push(item);
}

console.log("");
if (unfunded.length === 0) {
  console.log("Every catalogue stock token is funded.");
  process.exit(0);
}

// The totals for each way to pay, and the first one the wallet can afford (USDC, USDG, then SOL).
const reserve = await reserveLamports(conn);
const plans = {};
for (const [pay, token] of Object.entries(tokens)) {
  const estimates = [];
  for (const item of unfunded) estimates.push(await estimateBuy(conn, wallet, item, token, dollars));
  plans[pay] = { token, estimates, check: checkPlan({ solLamports: lamports, payRaw: held[pay] }, estimates.map((e) => e.cost), reserve) };
}
const suggested = ["usdc", "usdg", "sol"].find((p) => plans[p]?.check.ok) ?? null;
const amountPart = dollars === DEFAULT_FUND_USD ? "" : `${dollars} `;

console.log(`${unfunded.length} unfunded token${unfunded.length === 1 ? "" : "s"}, ${usd(dollars)} each.`);
if (suggested) {
  console.log(`Fund them all in one command (each buy signs and sends a real swap; without --yes it only prints the plan):`);
  console.log(`  npm run treasury:fund-all -- ${amountPart}--pay ${suggested} --yes`);
} else {
  console.log("The wallet cannot afford the whole plan with any pay token yet; see the totals below.");
}
console.log(`\nOr one at a time:`);
for (const item of unfunded) console.log(`  npm run treasury:buy -- ${item.id} ${dollars} --pay ${suggested ?? "usdc"} --yes`);

console.log(`\nNeeded for all ${unfunded.length}, by pay token:`);
for (const [pay, { token, estimates, check }] of Object.entries(plans)) {
  const rent = estimates.reduce((s, e) => s + e.cost.newAccountRent, 0);
  const tokenPart = token.isSol ? "" : `${payUi(check.payNeeded, token)} ${token.label} (holds ${payUi(held[pay], token)}) + `;
  console.log(
    `  --pay ${pay.padEnd(4)} ${tokenPart}${sol(check.solNeeded)} SOL (holds ${sol(lamports)})  ${check.ok ? "affordable" : `SHORT of ${check.reason === "sol" ? "SOL" : token.label}`}` +
      `${pay === suggested ? "  <- suggested" : ""}`,
  );
  if (pay === suggested || !suggested) {
    console.log(
      `           SOL: ${token.isSol ? `paid in ${sol(estimates.reduce((s, e) => s + e.payRaw, 0n))}, ` : ""}fees ${sol(estimates.reduce((s, e) => s + e.cost.feeLamports, 0))} (priority fee cap), ` +
        `new account rent ${sol(rent)}, temporary wrapped SOL ${sol(Math.max(0, ...estimates.map((e) => e.cost.tempAccountRent)))}, kept in wallet ${sol(reserve)}`,
    );
  }
}
