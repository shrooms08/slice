#!/usr/bin/env node
// Checks that every expected setting is present and non-empty in .env. Prints names only,
// never values. Exit code 1 when anything required is missing.
//   node scripts/check-env.mjs
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const REQUIRED = [
  "BITREFILL_API_KEY",
  "COINGECKO_API_KEY",
  "NEXT_PUBLIC_SOLANA_RPC_URL",
  "TEST_MODE",
  "SLICE_WALLET_SECRET",
  "SLICE_WALLET_ADDRESS",
  "QUOTE_SIGNING_SECRET",
  "ORDER_ENCRYPTION_KEY",
  "KV_REST_API_URL",
  "KV_REST_API_TOKEN",
];
// SOLANA_RPC_URL: the server's own, private RPC URL. Optional for now: until it is set, the server
// and scripts fall back to NEXT_PUBLIC_SOLANA_RPC_URL (the browser's domain-restricted key).
// LAUNCH_POOL_USD (default 0.25) and BOOST_CAP_USD_PER_WALLET (default 5): the launch boost budget
// and the per-wallet monthly boost cap, in US dollars. Unset means the default.
// SLICE_LOOKUP_TABLE_ADDRESS: Slice's own address lookup table (npm run alt:create), which makes
// payment transactions smaller. Unset: payments are built without it.
const OPTIONAL = [
  "SOLANA_RPC_URL",
  "LAUNCH_POOL_USD",
  "BOOST_CAP_USD_PER_WALLET",
  "JUPITER_API_KEY",
  "ALLOW_REAL_PURCHASES",
  "SLICE_LOOKUP_TABLE_ADDRESS",
  "KV_REST_API_READ_ONLY_TOKEN",
  "KV_URL",
  "REDIS_URL",
];
const DEFAULTS = { LAUNCH_POOL_USD: "0.25", BOOST_CAP_USD_PER_WALLET: "5" };

let text = "";
try {
  text = readFileSync(join(root, ".env"), "utf8");
} catch {
  console.error("No .env file found.");
  process.exit(1);
}
const present = new Set();
for (const raw of text.split(/\r?\n/)) {
  const line = raw.trim();
  if (!line || line.startsWith("#") || !line.includes("=")) continue;
  const name = line.slice(0, line.indexOf("=")).trim();
  const value = line.slice(line.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "");
  if (value) present.add(name);
}
const missing = REQUIRED.filter((n) => !present.has(n));
console.log(`Required: ${REQUIRED.length - missing.length}/${REQUIRED.length} present.`);
if (missing.length) console.log(`MISSING: ${missing.join(", ")}`);
const optionalMissing = OPTIONAL.filter((n) => !present.has(n));
if (optionalMissing.length) {
  console.log(`Optional, not set: ${optionalMissing.map((n) => (DEFAULTS[n] ? `${n} (default ${DEFAULTS[n]})` : n)).join(", ")}`);
}
if (!present.has("SOLANA_RPC_URL")) {
  console.log("Note: SOLANA_RPC_URL is not set, so the server uses NEXT_PUBLIC_SOLANA_RPC_URL. Set it to a private, unrestricted RPC key.");
}
process.exit(missing.length ? 1 : 0);
