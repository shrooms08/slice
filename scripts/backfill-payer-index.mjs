#!/usr/bin/env node
// Adds every existing order to its payer's index (orders created before My Slices existed).
// Idempotent: re-running changes nothing. Writes only index entries; never changes an order.
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/backfill-payer-index.mjs
import { Redis } from "@upstash/redis";
import { loadEnv, requireEnv } from "./lib/common.mjs";

loadEnv();
requireEnv(["KV_REST_API_URL", "KV_REST_API_TOKEN"]);
const redis = new Redis({ url: process.env.KV_REST_API_URL.trim(), token: process.env.KV_REST_API_TOKEN.trim() });

const STATUSES = ["paid", "card_ordered", "card_delivered", "cashback_sent", "cashback_pending", "refund_due"];
let seen = 0;
let added = 0;
for (const status of STATUSES) {
  for (const id of await redis.smembers(`slice:orders:${status}`)) {
    const order = await redis.get(`slice:order:${id}`);
    if (!order?.payer) continue;
    seen++;
    const key = `slice:orders-by-payer:${order.payer}`;
    if ((await redis.zscore(key, id)) != null) continue;
    await redis.zadd(key, { score: Date.parse(order.createdAt) || Date.now(), member: id });
    added++;
  }
}
console.log(`${seen} order(s) checked, ${added} added to their payer's index.`);
