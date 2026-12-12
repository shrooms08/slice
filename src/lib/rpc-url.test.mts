import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { serverRpcSource, serverRpcUrl } from "./rpc-url.ts";
import { MAINNET_PUBLIC_RPC_URL } from "./solana/config.ts";

const PRIVATE = "https://private.example/rpc?key=server";
const PUBLIC = "https://public.example/rpc?key=browser";

test("server RPC: SOLANA_RPC_URL first", () => {
  const env = { SOLANA_RPC_URL: PRIVATE, NEXT_PUBLIC_SOLANA_RPC_URL: PUBLIC };
  assert.equal(serverRpcUrl(env), PRIVATE);
  assert.equal(serverRpcSource(env), "SOLANA_RPC_URL");
});

test("server RPC: falls back to NEXT_PUBLIC_SOLANA_RPC_URL while SOLANA_RPC_URL is not set", () => {
  assert.equal(serverRpcUrl({ NEXT_PUBLIC_SOLANA_RPC_URL: PUBLIC }), PUBLIC);
  assert.equal(serverRpcUrl({ SOLANA_RPC_URL: "", NEXT_PUBLIC_SOLANA_RPC_URL: PUBLIC }), PUBLIC);
  assert.equal(serverRpcUrl({ SOLANA_RPC_URL: "   ", NEXT_PUBLIC_SOLANA_RPC_URL: ` ${PUBLIC} ` }), PUBLIC);
  assert.equal(serverRpcSource({ NEXT_PUBLIC_SOLANA_RPC_URL: PUBLIC }), "NEXT_PUBLIC_SOLANA_RPC_URL");
});

test("server RPC: public mainnet when neither is set", () => {
  assert.equal(serverRpcUrl({}), MAINNET_PUBLIC_RPC_URL);
  assert.equal(serverRpcSource({}), "public mainnet default");
});

test("browser code never reads SOLANA_RPC_URL", () => {
  // The browser's config reads only the public variable, and the server helper stays server-only.
  const config = readFileSync(new URL("./solana/config.ts", import.meta.url), "utf8");
  assert.doesNotMatch(config.replace(/NEXT_PUBLIC_SOLANA_RPC_URL/g, ""), /SOLANA_RPC_URL/);
  const server = readFileSync(new URL("./server/rpc.ts", import.meta.url), "utf8");
  assert.match(server, /^import "server-only";/);
});
