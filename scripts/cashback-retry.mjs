#!/usr/bin/env node
// Sends cashback for every order in cashback_pending, using the same code as the server.
// SENDS REAL TRANSACTIONS signed by the Slice wallet (only for orders whose cashback can be paid
// now: enough stock token and SOL). Prints order ids and outcomes, never codes or secrets.
//   npm run cashback:retry
import { Redis } from "@upstash/redis";
import { bitrefillClient } from "../src/lib/orders/bitrefill.ts";
import { sendCashback } from "../src/lib/orders/cashback.ts";
import { processOrder } from "../src/lib/orders/process.ts";
import { OrderStore } from "../src/lib/orders/store.ts";
import { BoostLedger, boostConfigFrom, boostHooks } from "../src/lib/orders/boost.ts";
import { connection, loadEnv, requireEnv, requireRpcUrl, sliceKeypair, solscanTx } from "./lib/common.mjs";

loadEnv();
requireEnv([
  "SLICE_WALLET_SECRET",
  "SLICE_WALLET_ADDRESS",
  "KV_REST_API_URL",
  "KV_REST_API_TOKEN",
  "COINGECKO_API_KEY",
  "BITREFILL_API_KEY",
  "ORDER_ENCRYPTION_KEY",
]);
requireRpcUrl();
const redis = new Redis({ url: process.env.KV_REST_API_URL.trim(), token: process.env.KV_REST_API_TOKEN.trim() });
const store = new OrderStore(redis);
// Same launch boost bookkeeping as the server: a retried cashback marks its locked boost paid.
const boost = boostHooks(new BoostLedger(redis, boostConfigFrom(process.env)));
const conn = connection();
const slice = sliceKeypair();

async function stockUsdPerUi(coingeckoId) {
  const url = `https://pro-api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(coingeckoId)}&vs_currencies=usd`;
  const res = await fetch(url, { headers: { "x-cg-pro-api-key": process.env.COINGECKO_API_KEY.trim() } });
  const price = (await res.json())?.[coingeckoId]?.usd;
  if (!(price > 0)) throw new Error(`No CoinGecko price for ${coingeckoId}.`);
  return price;
}

/** Sanity reference: CoinGecko onchain price per raw whole token, divided by the multiplier. */
async function referenceUsdPerUi(mint, uiMultiplier) {
  const url = `https://pro-api.coingecko.com/api/v3/onchain/simple/networks/solana/token_price/${mint}`;
  const res = await fetch(url, { headers: { "x-cg-pro-api-key": process.env.COINGECKO_API_KEY.trim() } });
  const price = Number((await res.json())?.data?.attributes?.token_prices?.[mint]);
  return price > 0 ? price / uiMultiplier : null;
}

const deps = {
  store,
  bitrefill: bitrefillClient(process.env.BITREFILL_API_KEY.trim()),
  sendCashback: (order, persist, beforeBroadcast) =>
    sendCashback(order, { connection: conn, slice, stockUsdPerUi, referenceUsdPerUi, persist, beforeBroadcast, log: (l) => console.log(`  ${l}`) }),
  payInvoice: async () => {
    throw new Error("cashback-retry never buys cards.");
  },
  encryptionKey: process.env.ORDER_ENCRYPTION_KEY.trim(),
  allowRealPurchases: false,
  boost,
  log: (l) => console.log(`  ${l}`),
};

const ids = await store.idsWithStatus("cashback_pending");
console.log(`${ids.length} order(s) with cashback pending.`);
let sent = 0;
for (const id of ids) {
  const order = await processOrder(id, deps, { retryCashback: true });
  if (!order) {
    console.log(`${id}: not found`);
    continue;
  }
  if (order.status === "cashback_sent") {
    sent++;
    console.log(`${id}: cashback sent ${order.cashback.amountRaw} raw. ${solscanTx(order.cashback.signature)}`);
  } else {
    console.log(`${id}: still ${order.status}${order.cashback.pendingReason ? ` (${order.cashback.pendingReason})` : ""}`);
  }
}
console.log(`Done: ${sent} sent, ${ids.length - sent} still pending.`);
