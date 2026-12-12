// Client-safe Solana config. NEXT_PUBLIC_ values are inlined into the browser bundle at build time,
// so only public, non-secret settings belong here.
export const MAINNET_PUBLIC_RPC_URL = "https://api.mainnet-beta.solana.com";

/** The browser's RPC URL (wallet adapter connection). Server code uses SERVER_RPC_URL instead. */
export const PUBLIC_RPC_URL =
  process.env.NEXT_PUBLIC_SOLANA_RPC_URL?.trim() || MAINNET_PUBLIC_RPC_URL;
