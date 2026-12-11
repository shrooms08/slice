// Transaction building blocks for payments. Builds and simulates only: nothing here signs or sends.
import "server-only";
import {
  AddressLookupTableAccount,
  ComputeBudgetProgram,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { cappedComputeUnitPrice, priorityFeeLamports } from "@/lib/fee-requirement";
import type { JupiterInstruction } from "@/lib/server/jupiter";
import { rpc, TOKEN_PROGRAM_ID } from "@/lib/server/solana-balances";

export const ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
export const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
export const MAX_TX_BYTES = 1232;
const CU_LIMIT_MAX = 1_400_000;

/** Associated token account address for an owner and mint. */
export function associatedTokenAddress(owner: PublicKey, mint: PublicKey, tokenProgram = TOKEN_PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync(
    [owner.toBuffer(), tokenProgram.toBuffer(), mint.toBuffer()],
    ASSOCIATED_TOKEN_PROGRAM_ID,
  )[0];
}

/** Associated Token Account program "CreateIdempotent" (instruction 1): succeeds if it already exists. */
export function createAtaIdempotentIx(
  payer: PublicKey,
  ata: PublicKey,
  owner: PublicKey,
  mint: PublicKey,
  tokenProgram = TOKEN_PROGRAM_ID,
): TransactionInstruction {
  return new TransactionInstruction({
    programId: ASSOCIATED_TOKEN_PROGRAM_ID,
    keys: [
      { pubkey: payer, isSigner: true, isWritable: true },
      { pubkey: ata, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: false, isWritable: false },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: tokenProgram, isSigner: false, isWritable: false },
    ],
    data: Buffer.from([1]),
  });
}

/** SPL Token "TransferChecked" (instruction 12): amount u64 LE, then decimals u8. */
export function transferCheckedIx(
  source: PublicKey,
  mint: PublicKey,
  destination: PublicKey,
  owner: PublicKey,
  amount: bigint,
  decimals: number,
  tokenProgram = TOKEN_PROGRAM_ID,
): TransactionInstruction {
  const data = Buffer.alloc(10);
  data.writeUInt8(12, 0);
  data.writeBigUInt64LE(amount, 1);
  data.writeUInt8(decimals, 9);
  return new TransactionInstruction({
    programId: tokenProgram,
    keys: [
      { pubkey: source, isSigner: false, isWritable: true },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: destination, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: true, isWritable: false },
    ],
    data,
  });
}

export function memoIx(text: string): TransactionInstruction {
  return new TransactionInstruction({ programId: MEMO_PROGRAM_ID, keys: [], data: Buffer.from(text, "utf8") });
}

export function fromJupiter(ix: JupiterInstruction): TransactionInstruction {
  return new TransactionInstruction({
    programId: new PublicKey(ix.programId),
    keys: ix.accounts.map((a) => ({ pubkey: new PublicKey(a.pubkey), isSigner: a.isSigner, isWritable: a.isWritable })),
    data: Buffer.from(ix.data, "base64"),
  });
}

/** Lookup tables from Jupiter's response, built locally as its docs show (no RPC fetch needed). */
export function lookupTables(raw: Record<string, string[]> | null): AddressLookupTableAccount[] {
  return Object.entries(raw ?? {}).map(
    ([key, addresses]) =>
      new AddressLookupTableAccount({
        key: new PublicKey(key),
        state: {
          deactivationSlot: BigInt("18446744073709551615"),
          lastExtendedSlot: 0,
          lastExtendedSlotStartIndex: 0,
          addresses: addresses.map((a) => new PublicKey(a)),
        },
      }),
  );
}

export async function accountExists(address: PublicKey): Promise<boolean> {
  return (await rpc().getAccountInfo(address, "confirmed")) !== null;
}

export class SimulationError extends Error {
  constructor(
    message: string,
    readonly code: "insufficient_balance" | "price_moved" | "simulation_failed",
    readonly logs: string[],
  ) {
    super(message);
    this.name = "SimulationError";
  }
}

function compile(
  feePayer: PublicKey,
  blockhash: string,
  instructions: TransactionInstruction[],
  alts: AddressLookupTableAccount[],
): VersionedTransaction {
  const message = new TransactionMessage({ payerKey: feePayer, recentBlockhash: blockhash, instructions }).compileToV0Message(alts);
  return new VersionedTransaction(message);
}

export type BuiltTransaction = {
  transaction: VersionedTransaction;
  blockhash: string;
  lastValidBlockHeight: number;
  unitsConsumed: number;
  computeUnitLimit: number;
  /** Compute unit price set on the transaction, micro-lamports. */
  computeUnitPrice: number;
  /** computeUnitLimit * computeUnitPrice, in lamports: at most PRIORITY_FEE_CAP_LAMPORTS. */
  priorityFeeLamports: number;
  bytes: number;
};

/** Writable accounts of a set of instructions: what a priority fee competes for. */
export function writableAccounts(instructions: TransactionInstruction[]): PublicKey[] {
  const seen = new Map<string, PublicKey>();
  for (const ix of instructions) for (const k of ix.keys) if (k.isWritable) seen.set(k.pubkey.toBase58(), k.pubkey);
  return [...seen.values()];
}

/** 90th percentile of recent per-slot priority fees for these accounts, from RPC. */
export async function recentPriorityFee(accounts: PublicKey[]): Promise<number> {
  try {
    const fees = await rpc().getRecentPrioritizationFees({ lockedWritableAccounts: accounts.slice(0, 128) });
    const values = fees.map((f) => f.prioritizationFee).sort((a, b) => a - b);
    return values.length ? values[Math.min(values.length - 1, Math.floor(values.length * 0.9))] : 0;
  } catch {
    return 0;
  }
}

// Placeholder blockhash for the simulation probe: simulation replaces it with a recent one.
const PROBE_BLOCKHASH = "11111111111111111111111111111111";

/**
 * Builds an unsigned v0 transaction, simulates it (no signature needed) to size the compute
 * limit, then builds the final transaction with that limit, a priority fee from current network
 * conditions (capped at PRIORITY_FEE_CAP_LAMPORTS in total), and a blockhash fetched last, right
 * before it is returned, so it is as fresh as possible when the user signs. Throws SimulationError
 * if the simulation fails, so a transaction that would fail is never handed to the user.
 */
export async function buildAndSimulate(opts: {
  feePayer: PublicKey;
  instructions: TransactionInstruction[];
  /** Compute unit prices suggested for this transaction (Jupiter, RPC), micro-lamports. */
  priceSuggestions: number[];
  alts?: AddressLookupTableAccount[];
}): Promise<BuiltTransaction> {
  const alts = opts.alts ?? [];
  const probePrice = cappedComputeUnitPrice(opts.priceSuggestions, CU_LIMIT_MAX);
  const probe = compile(
    opts.feePayer,
    PROBE_BLOCKHASH,
    [
      ComputeBudgetProgram.setComputeUnitLimit({ units: CU_LIMIT_MAX }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: probePrice }),
      ...opts.instructions,
    ],
    alts,
  );
  const sim = await rpc().simulateTransaction(probe, { sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" });
  if (sim.value.err) {
    const logs = sim.value.logs ?? [];
    const text = `${JSON.stringify(sim.value.err)} ${logs.join(" ")}`;
    // Token program error 0x1 is InsufficientFunds; the runtime reports lamport shortfalls in words.
    if (/insufficient (funds|lamports)|custom program error: 0x1\b|AccountNotFound/i.test(text)) {
      throw new SimulationError("Your wallet does not have enough to cover this payment and its network fee.", "insufficient_balance", logs);
    }
    if (/slippage|0x1771|0x1789|ExceededSlippage/i.test(text)) {
      throw new SimulationError("The price moved while preparing your payment.", "price_moved", logs);
    }
    throw new SimulationError("The payment transaction failed in simulation.", "simulation_failed", logs);
  }
  const unitsConsumed = sim.value.unitsConsumed ?? 0;
  const computeUnitLimit = unitsConsumed ? Math.min(Math.ceil(unitsConsumed * 1.2) + 1_000, CU_LIMIT_MAX) : CU_LIMIT_MAX;
  const computeUnitPrice = cappedComputeUnitPrice(opts.priceSuggestions, computeUnitLimit);

  // Fetched last, so the user signs the freshest possible blockhash.
  const { blockhash, lastValidBlockHeight } = await rpc().getLatestBlockhash("confirmed");
  const transaction = compile(
    opts.feePayer,
    blockhash,
    [
      ComputeBudgetProgram.setComputeUnitLimit({ units: computeUnitLimit }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: computeUnitPrice }),
      ...opts.instructions,
    ],
    alts,
  );
  return {
    transaction,
    blockhash,
    lastValidBlockHeight,
    unitsConsumed,
    computeUnitLimit,
    computeUnitPrice,
    priorityFeeLamports: priorityFeeLamports(computeUnitLimit, computeUnitPrice),
    bytes: transaction.serialize().length,
  };
}
