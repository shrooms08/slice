// Slice's own address lookup table: the accounts every payment references that Jupiter's lookup
// tables do not hold, so they cost 1 byte each instead of a 32-byte static key. Portable (no
// imports): shared by scripts/alt-create.mjs, the server builder and the tests.
//
// A second lookup table costs 34 bytes in a transaction (its address and two counts), so it pays off
// from two accounts loaded through it. Measured: SOL payments load 2 (Slice's USDC account and
// Jupiter's event authority, saving 28 bytes); token payments also the System program (58 bytes).
// Program ids a transaction invokes are always static keys (a protocol rule), so listing them here
// only helps where a program is passed as a plain account (the Token programs in a swap).

/** Addresses that are the same for every payment. Slice's wallet and USDC account are added per deployment. */
export const SLICE_TABLE_FIXED_ADDRESSES = [
  "D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf", // Jupiter v6 event authority (static in every swap)
  "11111111111111111111111111111111", // System program (a plain account in token payments)
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", // Token program
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb", // Token-2022 program (USDG and other Token-2022 mints)
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL", // Associated Token Account program
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC mint
  "So11111111111111111111111111111111111111112", // wrapped SOL mint
  "SysvarRent111111111111111111111111111111111", // rent sysvar (some pool programs take it)
] as const;

/**
 * Every address the table holds, in order: Slice's wallet, Slice's USDC account, then the fixed
 * list. The caller derives Slice's USDC account (the associated token account of the wallet).
 */
export function sliceTableAddresses(sliceWallet: string, sliceUsdcAccount: string): string[] {
  return [...new Set([sliceWallet, sliceUsdcAccount, ...SLICE_TABLE_FIXED_ADDRESSES])];
}

/** Bytes a transaction saves by loading `loaded` accounts through one extra lookup table (negative: it costs). */
export function extraTableSaving(loaded: number): number {
  if (loaded <= 0) return 0;
  // Each loaded account: 32-byte static key out, 1-byte index in. The table: 32-byte address and
  // two 1-byte counts.
  return loaded * 31 - 34;
}
