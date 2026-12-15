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
import {
  computeUnitLimitFor,
  CU_LIMIT_MAX,
  loadedAccountsDataLimitFor,
  loadedAccountsDataSizeLimitData,
} from "@/lib/tx-limits";
import type { JupiterInstruction } from "@/lib/server/jupiter";
import { rpc, TOKEN_PROGRAM_ID } from "@/lib/server/solana-balances";

export const ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
export const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
export { MAX_TX_BYTES, SAFE_TX_BYTES } from "@/lib/tx-limits";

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

/**
 * A payment transaction checked in simulation but not yet ready to sign: its instructions, limits
 * and size are final; its blockhash is a placeholder. finalizeTransaction turns it into the
 * transaction handed to the wallet.
 */
export type BuiltTransaction = {
  feePayer: PublicKey;
  /** Compute budget instructions first, then the payment's own instructions. */
  instructions: TransactionInstruction[];
  alts: AddressLookupTableAccount[];
  /** Compiled with the placeholder blockhash: right size and instructions, not for signing. */
  transaction: VersionedTransaction;
  unitsConsumed: number;
  computeUnitLimit: number;
  /** Compute unit price set on the transaction, micro-lamports. */
  computeUnitPrice: number;
  /** computeUnitLimit * computeUnitPrice, in lamports: at most PRIORITY_FEE_CAP_LAMPORTS. */
  priorityFeeLamports: number;
  /** SetLoadedAccountsDataSizeLimit value, from the simulated loaded account data. */
  loadedAccountsDataLimit: number;
  bytes: number;
};

/** The transaction the wallet signs: fresh blockhash, simulated as these exact bytes. */
export type FinalTransaction = BuiltTransaction & {
  blockhash: string;
  lastValidBlockHeight: number;
  /** Units the final simulation consumed. */
  finalUnitsConsumed: number;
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
 * The three compute budget instructions every payment carries, first: compute unit limit, price,
 * loaded account data limit. The protocol allows one of each and no combined form, so three
 * instructions (28 bytes, plus the program's static key) is the minimum for explicit limits.
 */
export function budgetInstructions(computeUnitLimit: number, computeUnitPrice: number, loadedAccountsDataLimit: number): TransactionInstruction[] {
  return [
    ComputeBudgetProgram.setComputeUnitLimit({ units: computeUnitLimit }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: computeUnitPrice }),
    new TransactionInstruction({ programId: ComputeBudgetProgram.programId, keys: [], data: Buffer.from(loadedAccountsDataSizeLimitData(loadedAccountsDataLimit)) }),
  ];
}

/**
 * The exact serialized size the payment transaction will have, before it is simulated: the
 * instructions after the compute budget instructions (whose sizes do not depend on their values),
 * compiled with each candidate set of lookup tables. Returns the smallest, or null when none fits
 * in a transaction at all.
 */
export function smallestCompile(
  feePayer: PublicKey,
  instructions: TransactionInstruction[],
  altSets: AddressLookupTableAccount[][],
): { alts: AddressLookupTableAccount[]; bytes: number } | null {
  let best: { alts: AddressLookupTableAccount[]; bytes: number } | null = null;
  for (const alts of altSets) {
    try {
      const bytes = compile(feePayer, PROBE_BLOCKHASH, [...budgetInstructions(CU_LIMIT_MAX, 1, 1), ...instructions], alts).serialize().length;
      if (!best || bytes < best.bytes) best = { alts, bytes };
    } catch {
      // web3.js throws when the compiled transaction is over the size limit.
    }
  }
  return best;
}

/** Turns a failed simulation into a SimulationError with a plain message. */
function simulationError(err: unknown, logs: string[]): SimulationError {
  const text = `${JSON.stringify(err)} ${logs.join(" ")}`;
  // Token program error 0x1 is InsufficientFunds; the runtime reports lamport shortfalls in words.
  if (/insufficient (funds|lamports)|custom program error: 0x1\b|AccountNotFound/i.test(text)) {
    return new SimulationError("Your wallet does not have enough to cover this payment and its network fee.", "insufficient_balance", logs);
  }
  if (/slippage|0x1771|0x1789|ExceededSlippage/i.test(text)) {
    return new SimulationError("The price moved while preparing your payment.", "price_moved", logs);
  }
  return new SimulationError("The payment transaction failed in simulation.", "simulation_failed", logs);
}

/**
 * Builds an unsigned v0 transaction and simulates it (no signature needed) to size its limits:
 * the compute unit limit and the loaded account data limit, each from what the simulation used
 * plus a margin and room for instructions a wallet may add while signing; a priority fee from
 * current network conditions (capped at PRIORITY_FEE_CAP_LAMPORTS in total). Throws
 * SimulationError if the simulation fails, so a transaction that would fail is never handed to
 * the user. The result still needs finalizeTransaction (fresh blockhash, final simulation).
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
  if (sim.value.err) throw simulationError(sim.value.err, sim.value.logs ?? []);
  const unitsConsumed = sim.value.unitsConsumed ?? 0;
  const loadedBytes = (sim.value as { loadedAccountsDataSize?: number }).loadedAccountsDataSize;
  const computeUnitLimit = computeUnitLimitFor(unitsConsumed);
  const computeUnitPrice = cappedComputeUnitPrice(opts.priceSuggestions, computeUnitLimit);
  const loadedAccountsDataLimit = loadedAccountsDataLimitFor(loadedBytes);
  const instructions = [...budgetInstructions(computeUnitLimit, computeUnitPrice, loadedAccountsDataLimit), ...opts.instructions];
  const transaction = compile(opts.feePayer, PROBE_BLOCKHASH, instructions, alts);
  return {
    feePayer: opts.feePayer,
    instructions,
    alts,
    transaction,
    unitsConsumed,
    computeUnitLimit,
    computeUnitPrice,
    priorityFeeLamports: priorityFeeLamports(computeUnitLimit, computeUnitPrice),
    loadedAccountsDataLimit,
    bytes: transaction.serialize().length,
  };
}

/**
 * The last step before the wallet: fetches the freshest blockhash, compiles the final transaction
 * and simulates those exact bytes (sigVerify false, its own blockhash, its own limits), as the
 * wallet will. Throws SimulationError if it would fail.
 */
export async function finalizeTransaction(built: BuiltTransaction): Promise<FinalTransaction> {
  const { blockhash, lastValidBlockHeight } = await rpc().getLatestBlockhash("confirmed");
  const transaction = compile(built.feePayer, blockhash, built.instructions, built.alts);
  const simulate = (replaceRecentBlockhash: boolean) =>
    rpc().simulateTransaction(transaction, { sigVerify: false, replaceRecentBlockhash, commitment: "confirmed" });
  let sim = await simulate(false);
  // A load-balanced RPC node a moment behind may not know the blockhash yet: ask once more, then
  // check the transaction itself on a recent blockhash.
  if (JSON.stringify(sim.value.err ?? "").includes("BlockhashNotFound")) {
    await new Promise((r) => setTimeout(r, 400));
    sim = await simulate(false);
    if (JSON.stringify(sim.value.err ?? "").includes("BlockhashNotFound")) sim = await simulate(true);
  }
  if (sim.value.err) throw simulationError(sim.value.err, sim.value.logs ?? []);
  return {
    ...built,
    transaction,
    blockhash,
    lastValidBlockHeight,
    finalUnitsConsumed: sim.value.unitsConsumed ?? 0,
    bytes: transaction.serialize().length,
  };
}
