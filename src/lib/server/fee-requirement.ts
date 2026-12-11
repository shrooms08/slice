// SOL requirement for payment transactions, from RPC rent values and the transaction itself.
import "server-only";
import {
  type AddressLookupTableAccount,
  ComputeBudgetProgram,
  PublicKey,
  SystemProgram,
  TransactionMessage,
  type VersionedTransaction,
} from "@solana/web3.js";
import { solRequirement, type Requirement } from "@/lib/fee-requirement";
import { USDC_MINT } from "@/lib/payment";
import { WRAPPED_SOL_MINT } from "@/lib/server/coingecko";
import { sliceWalletAddress } from "@/lib/server/env";
import { rpc, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@/lib/server/solana-balances";
import { ASSOCIATED_TOKEN_PROGRAM_ID, associatedTokenAddress } from "@/lib/server/solana-tx";
import { cached } from "@/lib/server/ttl-cache";

/** Size of an SPL Token account. */
const TOKEN_ACCOUNT_SIZE = 165;
/**
 * Token-2022 accounts grow with the mint's extensions. Slice's transactions do not create any,
 * but if a route does, price the rent for this conservative upper size.
 */
const TOKEN_2022_ACCOUNT_SIZE_UPPER = 300;

/** Compute budget Slice sets on the plain USDC transfer (see pay.ts). */
export const TRANSFER_CU_PRICE = 50_000;

// Used only for the checkout list, before a transaction exists. Prepare computes the exact value.
const ESTIMATE_SWAP_CU_LIMIT = 400_000;
const ESTIMATE_SWAP_CU_PRICE = 10_000;
const ESTIMATE_TRANSFER_CU_LIMIT = 40_000;

/** Rent-exempt minimum for an account of this size, from RPC. Cached: rent rarely changes. */
export function rentExemptMinimum(size: number): Promise<number> {
  return cached(`rent:${size}`, 60 * 60_000, () => rpc().getMinimumBalanceForRentExemption(size, "confirmed"));
}

function readU32(data: Uint8Array, offset: number): number {
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(offset, true);
}
function readU64(data: Uint8Array, offset: number): bigint {
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(offset, true);
}

/**
 * The exact requirement for a built transaction: its fee (base fee per signature plus the
 * priority fee from its own compute budget instructions), rent for every account it creates
 * that the payer funds and that does not exist yet, the payer's rent-exempt minimum, and the margin.
 */
export async function requirementForTransaction(
  tx: VersionedTransaction,
  alts: AddressLookupTableAccount[],
  payer: PublicKey,
): Promise<Requirement> {
  const { instructions } = TransactionMessage.decompile(tx.message, { addressLookupTableAccounts: alts });

  let computeUnitLimit = 200_000 * instructions.length; // runtime default when no limit is set
  let microLamportsPerComputeUnit = 0;
  const createdTokenAccounts: { address: PublicKey; tokenProgram: PublicKey }[] = [];
  let systemCreatedLamports = 0;

  for (const ix of instructions) {
    const data = ix.data;
    if (ix.programId.equals(ComputeBudgetProgram.programId)) {
      if (data[0] === 2) computeUnitLimit = readU32(data, 1);
      if (data[0] === 3) microLamportsPerComputeUnit = Number(readU64(data, 1));
    } else if (ix.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)) {
      // Create (no data or 0) and CreateIdempotent (1): funder, account, owner, mint, system, token program.
      if ((data.length === 0 || data[0] === 0 || data[0] === 1) && ix.keys[0]?.pubkey.equals(payer)) {
        createdTokenAccounts.push({ address: ix.keys[1].pubkey, tokenProgram: ix.keys[5].pubkey });
      }
    } else if (ix.programId.equals(SystemProgram.programId)) {
      // CreateAccount (0): u32 tag, u64 lamports, ... funded by keys[0].
      if (data.length >= 12 && readU32(data, 0) === 0 && ix.keys[0]?.pubkey.equals(payer)) {
        systemCreatedLamports += Number(readU64(data, 4));
      }
    }
  }

  // Accounts that already exist cost nothing to "create" idempotently.
  const unique = [...new Map(createdTokenAccounts.map((a) => [a.address.toBase58(), a])).values()];
  const existing = unique.length ? await rpc().getMultipleAccountsInfo(unique.map((a) => a.address), "confirmed") : [];
  const [tokenRent, token2022Rent, payerRentExemptMinimum] = await Promise.all([
    rentExemptMinimum(TOKEN_ACCOUNT_SIZE),
    rentExemptMinimum(TOKEN_2022_ACCOUNT_SIZE_UPPER),
    rentExemptMinimum(0),
  ]);
  const createdAccountRents = unique
    .filter((_, i) => !existing[i])
    .map((a) => (a.tokenProgram.equals(TOKEN_2022_PROGRAM_ID) ? token2022Rent : tokenRent));
  if (systemCreatedLamports > 0) createdAccountRents.push(systemCreatedLamports);

  return solRequirement({
    signatures: tx.message.header.numRequiredSignatures,
    computeUnitLimit,
    microLamportsPerComputeUnit,
    createdAccountRents,
    payerRentExemptMinimum,
  });
}

export type WalletRequirementEstimate = {
  /** Paying with native SOL (Jupiter wraps it in a temporary wSOL account). */
  sol: Requirement;
  /** Paying with USDC (a direct transfer). */
  usdc: Requirement;
  /** Paying with any other token (a Jupiter swap). */
  token: Requirement;
};

/** Requirement per payment route for this wallet, before any transaction is built. */
export async function estimateRequirements(payer: PublicKey): Promise<WalletRequirementEstimate> {
  const slice = new PublicKey(sliceWalletAddress());
  const usdc = new PublicKey(USDC_MINT);
  const sliceUsdc = associatedTokenAddress(slice, usdc, TOKEN_PROGRAM_ID);
  const payerWsol = associatedTokenAddress(payer, new PublicKey(WRAPPED_SOL_MINT), TOKEN_PROGRAM_ID);
  // Jupiter's swap also creates the payer's own USDC account when it is missing, even though the
  // output goes to Slice's account. The payer funds it and it stays open.
  const payerUsdc = associatedTokenAddress(payer, usdc, TOKEN_PROGRAM_ID);
  const [[sliceUsdcInfo, payerWsolInfo, payerUsdcInfo], tokenRent, payerRentExemptMinimum] = await Promise.all([
    rpc().getMultipleAccountsInfo([sliceUsdc, payerWsol, payerUsdc], "confirmed"),
    rentExemptMinimum(TOKEN_ACCOUNT_SIZE),
    rentExemptMinimum(0),
  ]);
  const ifMissing = (info: unknown) => (info ? [] : [tokenRent]);
  const sliceRent = ifMissing(sliceUsdcInfo);
  const swapRents = [...sliceRent, ...ifMissing(payerUsdcInfo)];
  const swap = { signatures: 1, computeUnitLimit: ESTIMATE_SWAP_CU_LIMIT, microLamportsPerComputeUnit: ESTIMATE_SWAP_CU_PRICE, payerRentExemptMinimum };
  return {
    sol: solRequirement({ ...swap, createdAccountRents: [...swapRents, ...ifMissing(payerWsolInfo)] }),
    token: solRequirement({ ...swap, createdAccountRents: swapRents }),
    usdc: solRequirement({
      signatures: 1,
      computeUnitLimit: ESTIMATE_TRANSFER_CU_LIMIT,
      microLamportsPerComputeUnit: TRANSFER_CU_PRICE,
      createdAccountRents: sliceRent,
      payerRentExemptMinimum,
    }),
  };
}
