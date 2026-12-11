// Reads a wallet's SOL and SPL token balances over RPC. Read-only: no transactions.
import "server-only";
import { Connection, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { SOLANA_RPC_URL } from "@/lib/solana/config";

export const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const TOKEN_2022_PROGRAM_ID = new PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");

export type TokenBalance = {
  mint: string;
  program: "token" | "token-2022";
  decimals: number;
  /** Sum over all of the owner's accounts for this mint, in UI units (what wallets display). */
  balance: number;
  /** UI units per raw whole token. 1 unless the mint has a Token-2022 scaled UI amount. */
  uiMultiplier: number;
};

export type MintInfo = { decimals: number; uiMultiplier: number; program: "token" | "token-2022" };

type ScaledUiAmountConfig = { multiplier?: string; newMultiplier?: string; newMultiplierEffectiveTimestamp?: number | string };

/**
 * The multiplier wallets apply to raw amounts. Token-2022's scaled UI amount extension is how
 * tokenized stocks (xStocks) apply splits and dividends: NFLXx after Netflix's 10-for-1 split has
 * newMultiplier 10. The new multiplier applies once its effective time has passed.
 */
function effectiveMultiplier(config: ScaledUiAmountConfig | undefined, nowSeconds: number): number {
  if (!config) return 1;
  const pending = Number(config.newMultiplier);
  const current = Number(config.multiplier);
  const value = nowSeconds >= Number(config.newMultiplierEffectiveTimestamp ?? Infinity) ? pending : current;
  return Number.isFinite(value) && value > 0 ? value : 1;
}

type ParsedMint = { decimals?: number; extensions?: { extension: string; state?: unknown }[] };

/** Decimals and UI multiplier for each mint. Addresses that are not mints are left out. */
export async function getMintInfo(mints: readonly string[]): Promise<Map<string, MintInfo>> {
  const out = new Map<string, MintInfo>();
  const now = Math.floor(Date.now() / 1000);
  for (let i = 0; i < mints.length; i += 100) {
    const batch = mints.slice(i, i + 100);
    const { value } = await rpc().getMultipleParsedAccounts(batch.map((m) => new PublicKey(m)));
    value.forEach((acc, j) => {
      const data = acc?.data;
      if (!data || Buffer.isBuffer(data) || data.parsed?.type !== "mint") return;
      const program = data.program === "spl-token-2022" ? "token-2022" : data.program === "spl-token" ? "token" : null;
      const info = data.parsed.info as ParsedMint;
      if (!program || typeof info?.decimals !== "number") return;
      const scaled = info.extensions?.find((e) => e.extension === "scaledUiAmountConfig")?.state as
        | ScaledUiAmountConfig
        | undefined;
      out.set(batch[j], { decimals: info.decimals, uiMultiplier: effectiveMultiplier(scaled, now), program });
    });
  }
  return out;
}

export type WalletBalances = { sol: number; lamports: number; tokens: TokenBalance[] };

let connection: Connection | null = null;
export function rpc(): Connection {
  return (connection ??= new Connection(SOLANA_RPC_URL, "confirmed"));
}

type ParsedTokenAccount = {
  info?: { mint?: string; tokenAmount?: { amount?: string; decimals?: number; uiAmountString?: string } };
};

async function tokenBalances(owner: PublicKey, programId: PublicKey, program: TokenBalance["program"]) {
  const { value } = await rpc().getParsedTokenAccountsByOwner(owner, { programId });
  return value.map(({ account }) => {
    const parsed = (account.data.parsed as ParsedTokenAccount | undefined)?.info;
    return {
      mint: parsed?.mint ?? "",
      program,
      decimals: parsed?.tokenAmount?.decimals ?? 0,
      raw: BigInt(parsed?.tokenAmount?.amount ?? "0"),
      // The RPC applies the mint's scaled UI multiplier here, exactly as wallets display it.
      ui: Number(parsed?.tokenAmount?.uiAmountString ?? "0"),
    };
  });
}

/** SOL balance plus every non-zero token balance under both the Token and Token-2022 programs. */
export async function getWalletBalances(owner: PublicKey): Promise<WalletBalances> {
  const [lamports, classic, t22] = await Promise.all([
    rpc().getBalance(owner),
    tokenBalances(owner, TOKEN_PROGRAM_ID, "token"),
    tokenBalances(owner, TOKEN_2022_PROGRAM_ID, "token-2022"),
  ]);

  // One owner can hold several accounts for the same mint: add them up.
  type Sum = { program: TokenBalance["program"]; decimals: number; raw: bigint; ui: number };
  const byMint = new Map<string, Sum>();
  for (const acc of [...classic, ...t22]) {
    if (!acc.mint || acc.raw === BigInt(0)) continue;
    const prev = byMint.get(acc.mint);
    byMint.set(acc.mint, {
      program: acc.program,
      decimals: acc.decimals,
      raw: (prev?.raw ?? BigInt(0)) + acc.raw,
      ui: (prev?.ui ?? 0) + acc.ui,
    });
  }

  const tokens = [...byMint].map(([mint, { program, decimals, raw, ui }]) => {
    const rawWhole = Number(raw) / 10 ** decimals;
    const uiMultiplier = ui > 0 && rawWhole > 0 ? ui / rawWhole : 1;
    return { mint, program, decimals, uiMultiplier, balance: ui > 0 ? ui : rawWhole };
  });
  return { sol: lamports / LAMPORTS_PER_SOL, lamports, tokens };
}
