#!/usr/bin/env node
// Swaps a dollar value of USDC, USDG or SOL from the Slice wallet into an item's stock token
// through Jupiter, to fund cashback. SENDS A REAL TRANSACTION signed by the Slice wallet.
// Refuses to run without --yes. --simulate builds and simulates the swap without signing.
//   npm run treasury:buy -- <item> <usd-amount> [--pay usdc|usdg|sol] --yes
//   e.g. npm run treasury:buy -- nike 0.02 --pay usdg --yes    (buys $0.02 of Nike stock with USDG)
//        npm run treasury:buy -- nike 0.02 --pay sol --simulate
import { PublicKey } from "@solana/web3.js";
import { CATALOGUE, findItem } from "../src/lib/catalogue.ts";
import { PAY_WITH, parsePay, parseUsd } from "../src/lib/treasury-plan.ts";
import { connection, fail, loadEnv, requireEnv, requireRpcUrl, sliceKeypair, solscanTx } from "./lib/common.mjs";
import { buyStock, payToken } from "./lib/treasury.mjs";

const argv = process.argv.slice(2);
const payIndex = argv.indexOf("--pay");
const payArg = payIndex > -1 ? argv[payIndex + 1] : undefined;
const [itemId, usdText] = argv.filter((a, i) => !a.startsWith("--") && !(payIndex > -1 && i === payIndex + 1));
const usage =
  `Usage: npm run treasury:buy -- <item> <usd-amount> [--pay ${PAY_WITH.join("|")}] --yes   (or --simulate)\n` +
  `  items: ${CATALOGUE.map((i) => i.id).join(", ")}`;
if (!itemId || !usdText) fail(usage);
const item = findItem(itemId);
if (!item) fail(`Unknown item "${itemId}".\n${usage}`);
const dollars = parseUsd(usdText);
if (dollars === null) fail(`Invalid dollar amount "${usdText}".`);
const pay = parsePay(payArg);
if (!pay) fail(`Unknown --pay "${payArg}". Use ${PAY_WITH.join(", ")}.`);
const simulate = argv.includes("--simulate");
if (!simulate && !argv.includes("--yes")) {
  fail(
    `This swaps $${usdText} of ${pay.toUpperCase()} from the Slice wallet into ${item.stock.symbol} (${item.stock.company} stock) on mainnet.\n` +
      `Re-run with --yes to do it, or --simulate to only simulate it. Nothing was done.`,
  );
}

loadEnv();
requireEnv(simulate ? ["SLICE_WALLET_ADDRESS", "COINGECKO_API_KEY"] : ["SLICE_WALLET_SECRET", "SLICE_WALLET_ADDRESS", "COINGECKO_API_KEY"]);
if (!simulate) requireRpcUrl(); // sending needs a set RPC URL; plans and simulations may use public mainnet
const conn = connection();
const signer = simulate ? null : sliceKeypair();
const wallet = signer ? signer.publicKey : new PublicKey(process.env.SLICE_WALLET_ADDRESS.trim());

let token;
try {
  token = await payToken(conn, pay);
} catch (e) {
  fail(`${e.message} Nothing was done.`);
}
const result = await buyStock({ conn, wallet, signer, item, token, dollars, mode: simulate ? "simulate" : "send", log: (l) => console.log(l) });
if (result.status === "simulated") {
  console.log(`Simulated: ${result.spent} -> about ${result.outUi} ${item.stock.symbol} (minimum ${result.minUi}). ${result.message} Nothing was signed or sent.`);
} else if (result.status === "sent") {
  console.log(`Done: ${result.message}, paid with ${result.spent}. ${solscanTx(result.signature)}`);
} else {
  if (result.logs) for (const l of result.logs) console.error(`  ${l}`);
  fail(`${result.status === "no_route" ? "No Jupiter route: " : ""}${result.message}${result.signature ? ` ${solscanTx(result.signature)}` : ""}`);
}
