// Which Solana RPC URL the server side uses. Pure, unit tested; imported only by server code
// (src/lib/server/rpc.ts) and the operator scripts, never by browser code.
//
// Two settings, so the key that ships in the browser bundle is not the one the server uses:
// - NEXT_PUBLIC_SOLANA_RPC_URL: inlined into the browser bundle at build time. Use a key that
//   the provider restricts to the site's domain.
// - SOLANA_RPC_URL: server only (API routes, scripts). A private, unrestricted key.
import { MAINNET_PUBLIC_RPC_URL } from "./solana/config.ts";

type Env = Record<string, string | undefined>;

/** SOLANA_RPC_URL, else NEXT_PUBLIC_SOLANA_RPC_URL (until the server value is set), else public mainnet. */
export function serverRpcUrl(env: Env): string {
  return env.SOLANA_RPC_URL?.trim() || env.NEXT_PUBLIC_SOLANA_RPC_URL?.trim() || MAINNET_PUBLIC_RPC_URL;
}

/** Which setting serverRpcUrl takes its value from (a name, never the value). */
export function serverRpcSource(env: Env): "SOLANA_RPC_URL" | "NEXT_PUBLIC_SOLANA_RPC_URL" | "public mainnet default" {
  if (env.SOLANA_RPC_URL?.trim()) return "SOLANA_RPC_URL";
  if (env.NEXT_PUBLIC_SOLANA_RPC_URL?.trim()) return "NEXT_PUBLIC_SOLANA_RPC_URL";
  return "public mainnet default";
}
