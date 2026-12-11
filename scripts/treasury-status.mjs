#!/usr/bin/env node
// Prints the Slice wallet's public address and its SOL, USDC and stock token balances.
// Read-only. No secrets: uses only SLICE_WALLET_ADDRESS.
//   npm run treasury:status
import { PublicKey } from "@solana/web3.js";
import { CATALOGUE } from "../src/lib/catalogue.ts";
import { ata, readMint, TOKEN_PROGRAM_ID, tokenBalanceRaw, USDC_MINT } from "../src/lib/orders/onchain.ts";
import { connection, loadEnv, requireEnv } from "./lib/common.mjs";

loadEnv();
requireEnv(["SLICE_WALLET_ADDRESS"]);
const conn = connection();
const wallet = new PublicKey(process.env.SLICE_WALLET_ADDRESS.trim());

const lamports = await conn.getBalance(wallet, "confirmed");
const usdcRaw = await tokenBalanceRaw(conn, ata(wallet, USDC_MINT, TOKEN_PROGRAM_ID));

console.log(`Slice wallet: ${wallet.toBase58()}`);
console.log(`SOL:   ${(lamports / 1e9).toLocaleString("en-US", { maximumFractionDigits: 9 })}`);
console.log(`USDC:  ${(Number(usdcRaw) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 6 })}`);
for (const item of CATALOGUE) {
  const mint = await readMint(conn, new PublicKey(item.stock.solanaMint));
  const raw = await tokenBalanceRaw(conn, ata(wallet, mint.mint, mint.tokenProgram));
  const ui = (Number(raw) * mint.uiMultiplier) / 10 ** mint.decimals;
  console.log(
    `${item.stock.symbol.padEnd(6)} ${ui.toLocaleString("en-US", { maximumFractionDigits: mint.decimals })} ` +
      `(${raw} raw) ${item.stock.company} stock, for ${item.name} cashback`,
  );
}
