// Shared helpers for the Slice operator scripts. Never prints secret values.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Connection, Keypair } from "@solana/web3.js";
import { base58Decode } from "../../src/lib/orders/reveal.ts";

export const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Loads .env into process.env (existing variables win). Values are never printed. */
export function loadEnv() {
  let text = "";
  try {
    text = readFileSync(join(root, ".env"), "utf8");
  } catch {
    fail("No .env file found in the project root.");
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const name = line.slice(0, line.indexOf("=")).trim();
    const value = line.slice(line.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "");
    if (!(name in process.env)) process.env[name] = value;
  }
}

/** Stops before doing anything if a needed setting is missing. Prints names only. */
export function requireEnv(names) {
  const missing = names.filter((n) => !process.env[n]?.trim());
  if (missing.length) fail(`Missing in .env: ${missing.join(", ")}. Nothing was done.`);
}

export function fail(message) {
  console.error(message);
  process.exit(1);
}

export function connection() {
  const url = process.env.NEXT_PUBLIC_SOLANA_RPC_URL?.trim() || "https://api.mainnet-beta.solana.com";
  return new Connection(url, "confirmed");
}

/** The Slice wallet keypair, checked against SLICE_WALLET_ADDRESS. */
export function sliceKeypair() {
  const kp = Keypair.fromSecretKey(base58Decode(process.env.SLICE_WALLET_SECRET.trim()));
  if (kp.publicKey.toBase58() !== process.env.SLICE_WALLET_ADDRESS.trim()) {
    fail("SLICE_WALLET_SECRET does not match SLICE_WALLET_ADDRESS. Nothing was done.");
  }
  return kp;
}

export const solscanTx = (sig) => `https://solscan.io/tx/${sig}`;
