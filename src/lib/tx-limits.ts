// Limits for the payment transaction the wallet signs. Pure, unit tested.
//
// Phantom (docs.phantom.com, "Transaction simulation warning") shows "This dApp could be
// malicious" when it cannot simulate a transaction. Its guidance: one signer, sign with
// signTransaction and submit through our RPC, stay clear of the size limit, set the compute unit
// and loaded account data limits explicitly, and simulate with sigVerify false before asking for
// a signature. The wallet may also add its own guard instructions before it simulates, so every
// limit keeps headroom for them.

/** Solana's packet size limit for one transaction. */
export const MAX_TX_BYTES = 1232;
/** A built payment must stay at or under this: 200 bytes of headroom for wallet-added instructions. */
export const SAFE_TX_BYTES = 1032;

/** Reference ids are 12 random bytes, base64url: always 16 characters. */
export const REFERENCE_ID_LENGTH = 16;
/** The payment memo, "slice:<reference id>": a fixed 22 bytes. Rate and boost data stay in the signed quote. */
export const MEMO_BYTES = "slice:".length + REFERENCE_ID_LENGTH;

export const CU_LIMIT_MAX = 1_400_000;
/** Compute units left over for instructions a wallet adds while signing (guard assertions). */
export const WALLET_CU_HEADROOM = 30_000;
/** The runtime's default and maximum loaded account data per transaction: 64 MiB. */
export const MAX_LOADED_ACCOUNTS_DATA_BYTES = 64 * 1024 * 1024;
/** Loaded account data left over for wallet-added instructions (their program and accounts). */
export const WALLET_LOADED_DATA_HEADROOM = 2 * 1024 * 1024;

/** Compute unit limit from the simulated units: 20% + 1,000 margin, plus wallet headroom, capped. */
export function computeUnitLimitFor(unitsConsumed: number): number {
  if (!(unitsConsumed > 0)) return CU_LIMIT_MAX;
  return Math.min(Math.ceil(unitsConsumed * 1.2) + 1_000 + WALLET_CU_HEADROOM, CU_LIMIT_MAX);
}

/** Loaded account data limit from the simulation: 25% margin, plus wallet headroom, capped at 64 MiB. */
export function loadedAccountsDataLimitFor(loadedBytes: number | undefined): number {
  if (!loadedBytes || !(loadedBytes > 0)) return MAX_LOADED_ACCOUNTS_DATA_BYTES;
  return Math.min(Math.ceil(loadedBytes * 1.25) + WALLET_LOADED_DATA_HEADROOM, MAX_LOADED_ACCOUNTS_DATA_BYTES);
}

/** ComputeBudget instruction 4, SetLoadedAccountsDataSizeLimit(u32): its data bytes. */
export function loadedAccountsDataSizeLimitData(bytes: number): Uint8Array {
  const data = new Uint8Array(5);
  data[0] = 4;
  new DataView(data.buffer).setUint32(1, bytes, true);
  return data;
}

/** Whether a built payment is small enough to hand to a wallet. */
export function withinSafeSize(serializedBytes: number): boolean {
  return serializedBytes <= SAFE_TX_BYTES;
}
