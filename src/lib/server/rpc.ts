import "server-only";
import { serverRpcUrl } from "@/lib/rpc-url";

/**
 * The server's Solana RPC URL: SOLANA_RPC_URL, falling back to NEXT_PUBLIC_SOLANA_RPC_URL while
 * the server value is not set. Read at runtime on the server; never part of the browser bundle.
 */
export const SERVER_RPC_URL = serverRpcUrl({
  SOLANA_RPC_URL: process.env.SOLANA_RPC_URL,
  NEXT_PUBLIC_SOLANA_RPC_URL: process.env.NEXT_PUBLIC_SOLANA_RPC_URL,
});
