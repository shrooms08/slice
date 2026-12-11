// On-chain building blocks for transactions signed by the Slice wallet (cashback, invoice
// payment, treasury swaps). Portable: used by the Next server and by the scripts.
// Same delivery rules as customer payments: priority fee from current network conditions capped
// at 0.0001 SOL, the freshest blockhash, first send with preflight, rebroadcast every 2 seconds
// until confirmed or the blockhash's last valid block height has passed.
import {
  type AddressLookupTableAccount,
  ComputeBudgetProgram,
  type Connection,
  type Keypair,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { cappedComputeUnitPrice, priorityFeeLamports, PRIORITY_FEE_CAP_LAMPORTS, solRequirement } from "../fee-requirement.ts";
import { createHash } from "node:crypto";
import { base58Encode } from "../base58.ts";

/**
 * On-chain memo tag for an order. A hash, not the order id: the id gives access to the order page,
 * and memos are public.
 */
export function orderMemo(purpose: "cashback" | "invoice", orderId: string): string {
  return `slice-${purpose}:${createHash("sha256").update(orderId).digest("hex").slice(0, 16)}`;
}

export const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const TOKEN_2022_PROGRAM_ID = new PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
export const ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
export const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
export const USDC_MINT = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const CU_LIMIT_MAX = 1_400_000;
const PROBE_BLOCKHASH = "11111111111111111111111111111111";

export function ata(owner: PublicKey, mint: PublicKey, tokenProgram: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([owner.toBuffer(), tokenProgram.toBuffer(), mint.toBuffer()], ASSOCIATED_TOKEN_PROGRAM_ID)[0];
}

export function createAtaIdempotentIx(payer: PublicKey, account: PublicKey, owner: PublicKey, mint: PublicKey, tokenProgram: PublicKey) {
  return new TransactionInstruction({
    programId: ASSOCIATED_TOKEN_PROGRAM_ID,
    keys: [
      { pubkey: payer, isSigner: true, isWritable: true },
      { pubkey: account, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: false, isWritable: false },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: tokenProgram, isSigner: false, isWritable: false },
    ],
    data: Buffer.from([1]),
  });
}

/** TransferChecked (instruction 12) for both Token and Token-2022. */
export function transferCheckedIx(
  source: PublicKey,
  mint: PublicKey,
  destination: PublicKey,
  owner: PublicKey,
  amount: bigint,
  decimals: number,
  tokenProgram: PublicKey,
) {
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

export function memoIx(text: string) {
  return new TransactionInstruction({ programId: MEMO_PROGRAM_ID, keys: [], data: Buffer.from(text, "utf8") });
}

// ---------- mints ----------

export type MintState = {
  mint: PublicKey;
  tokenProgram: PublicKey;
  decimals: number;
  uiMultiplier: number;
  extensions: string[];
  transferHookProgram: string | null;
  paused: boolean;
  /** Size of a new associated token account for this mint, in bytes. */
  tokenAccountSize: number;
};

/**
 * Size of an associated token account. Token: 165. Token-2022: 165 + account type byte + TLV
 * entries the account gets from the mint (ImmutableOwner always for ATAs; TransferHookAccount,
 * PausableAccount, NonTransferableAccount, TransferFeeAmount when the mint has those). Matches
 * a simulated account creation for Take-Two and Netflix stock: 179 bytes.
 */
export function tokenAccountSize(tokenProgram: PublicKey, extensions: string[]): number {
  if (!tokenProgram.equals(TOKEN_2022_PROGRAM_ID)) return 165;
  let size = 165 + 1 + 4; // base, account type, ImmutableOwner (no data)
  if (extensions.includes("transferHook")) size += 4 + 1;
  if (extensions.includes("pausableConfig")) size += 4;
  if (extensions.includes("nonTransferable")) size += 4;
  if (extensions.includes("transferFeeConfig")) size += 4 + 8;
  return size;
}

type ParsedExt = { extension: string; state?: Record<string, unknown> };

export async function readMint(connection: Connection, mint: PublicKey): Promise<MintState> {
  const info = await connection.getParsedAccountInfo(mint, "confirmed");
  const data = info.value?.data;
  if (!info.value || !data || Buffer.isBuffer(data) || data.parsed?.type !== "mint") throw new Error(`${mint.toBase58()} is not a token mint.`);
  const tokenProgram = info.value.owner;
  const parsed = data.parsed.info as { decimals: number; extensions?: ParsedExt[] };
  const exts = parsed.extensions ?? [];
  const find = (name: string) => exts.find((e) => e.extension === name)?.state ?? null;
  const scaled = find("scaledUiAmountConfig");
  let uiMultiplier = 1;
  if (scaled) {
    const now = Date.now() / 1000;
    const pending = Number(scaled.newMultiplier);
    const current = Number(scaled.multiplier);
    const value = now >= Number(scaled.newMultiplierEffectiveTimestamp ?? Infinity) ? pending : current;
    if (Number.isFinite(value) && value > 0) uiMultiplier = value;
  }
  const hook = find("transferHook");
  const extensions = exts.map((e) => e.extension);
  return {
    mint,
    tokenProgram,
    decimals: parsed.decimals,
    uiMultiplier,
    extensions,
    transferHookProgram: (hook?.programId as string | null | undefined) ?? null,
    paused: Boolean(find("pausableConfig")?.paused),
    tokenAccountSize: tokenAccountSize(tokenProgram, extensions),
  };
}

export async function tokenBalanceRaw(connection: Connection, account: PublicKey): Promise<bigint> {
  const info = await connection.getAccountInfo(account, "confirmed");
  if (!info || info.data.length < 72) return 0n;
  return info.data.readBigUInt64LE(64); // amount at offset 64 for Token and Token-2022
}

// ---------- building, signing and sending ----------

async function recentPriorityFee(connection: Connection, instructions: TransactionInstruction[]): Promise<number> {
  const accounts = new Map<string, PublicKey>();
  for (const ix of instructions) for (const k of ix.keys) if (k.isWritable) accounts.set(k.pubkey.toBase58(), k.pubkey);
  try {
    const fees = await connection.getRecentPrioritizationFees({ lockedWritableAccounts: [...accounts.values()].slice(0, 128) });
    const values = fees.map((f) => f.prioritizationFee).sort((a, b) => a - b);
    return values.length ? values[Math.min(values.length - 1, Math.floor(values.length * 0.9))] : 0;
  } catch {
    return 0;
  }
}

function compile(payer: PublicKey, blockhash: string, instructions: TransactionInstruction[], alts: AddressLookupTableAccount[]) {
  return new VersionedTransaction(new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions }).compileToV0Message(alts));
}

export type SignedTransaction = {
  transaction: VersionedTransaction;
  signature: string;
  lastValidBlockHeight: number;
  computeUnitLimit: number;
  computeUnitPrice: number;
  priorityFeeLamports: number;
};

export type SimulationFailure = { simulationError: string; logs: string[] };

/**
 * Simulates (to size the compute limit), then builds and signs the final transaction with a
 * capped network priority fee and a blockhash fetched last. Does not send.
 */
export async function buildAndSign(
  connection: Connection,
  signer: Keypair,
  instructions: TransactionInstruction[],
  opts: { priceSuggestions?: number[]; alts?: AddressLookupTableAccount[] } = {},
): Promise<SignedTransaction | SimulationFailure> {
  const alts = opts.alts ?? [];
  const suggestions = [...(opts.priceSuggestions ?? []), await recentPriorityFee(connection, instructions)];
  const probe = compile(
    signer.publicKey,
    PROBE_BLOCKHASH,
    [
      ComputeBudgetProgram.setComputeUnitLimit({ units: CU_LIMIT_MAX }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: cappedComputeUnitPrice(suggestions, CU_LIMIT_MAX) }),
      ...instructions,
    ],
    alts,
  );
  const sim = await connection.simulateTransaction(probe, { sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" });
  if (sim.value.err) return { simulationError: JSON.stringify(sim.value.err), logs: sim.value.logs ?? [] };
  const units = sim.value.unitsConsumed ?? 0;
  const computeUnitLimit = units ? Math.min(Math.ceil(units * 1.2) + 1_000, CU_LIMIT_MAX) : CU_LIMIT_MAX;
  const computeUnitPrice = cappedComputeUnitPrice(suggestions, computeUnitLimit);
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const transaction = compile(
    signer.publicKey,
    blockhash,
    [
      ComputeBudgetProgram.setComputeUnitLimit({ units: computeUnitLimit }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: computeUnitPrice }),
      ...instructions,
    ],
    alts,
  );
  transaction.sign([signer]);
  return {
    transaction,
    signature: base58Encode(transaction.signatures[0]),
    lastValidBlockHeight,
    computeUnitLimit,
    computeUnitPrice,
    priorityFeeLamports: priorityFeeLamports(computeUnitLimit, computeUnitPrice),
  };
}

export type SendOutcome = { status: "confirmed" | "failed" | "expired"; signature: string; error?: string };

/**
 * First send with preflight, then rebroadcast every 2 seconds until the signature is confirmed
 * or the last valid block height has passed. "expired" is returned only when the FINALIZED block
 * height (read before the status lookup) has passed it and the network has no record of the
 * signature. Finalized lags the tip, so a lagging RPC node cannot make a landed transaction look
 * expired and cause a second send.
 */
export async function sendAndConfirm(
  connection: Connection,
  signed: Pick<SignedTransaction, "transaction" | "signature" | "lastValidBlockHeight">,
  log: (line: string) => void = () => {},
): Promise<SendOutcome> {
  const bytes = signed.transaction.serialize();
  const sig = signed.signature;
  try {
    await connection.sendRawTransaction(bytes, { skipPreflight: false, preflightCommitment: "confirmed", maxRetries: 0 });
    log(`sent ${sig.slice(0, 12)}…`);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    // A preflight (simulation) rejection means the RPC did not forward it: nothing was sent.
    if (/simulation failed|preflight|blockhash not found/i.test(message)) {
      log(`first send refused: ${message.slice(0, 200)}`);
      return { status: "failed", signature: sig, error: message.slice(0, 300) };
    }
    // Anything else (timeout, network) may have been forwarded: keep rebroadcasting and let the
    // chain decide.
    log(`first send uncertain (${message.slice(0, 120)}); rebroadcasting`);
  }
  for (;;) {
    await new Promise((r) => setTimeout(r, 2_000));
    const height = await connection.getBlockHeight("finalized");
    const { value } = await connection.getSignatureStatuses([sig], { searchTransactionHistory: true });
    const s = value[0];
    if (s?.err) return { status: "failed", signature: sig, error: JSON.stringify(s.err) };
    if (s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized")) return { status: "confirmed", signature: sig };
    if (height > signed.lastValidBlockHeight && !s) return { status: "expired", signature: sig };
    try {
      await connection.sendRawTransaction(bytes, { skipPreflight: true, maxRetries: 0 });
    } catch {
      // Rebroadcast errors are expected once the transaction lands; the status check decides.
    }
  }
}

/** Current state of a previously sent signature, without sending anything. */
export async function signatureState(
  connection: Connection,
  signature: string,
  lastValidBlockHeight: number,
): Promise<"confirmed" | "failed" | "pending" | "expired"> {
  const height = await connection.getBlockHeight("finalized"); // see sendAndConfirm
  const { value } = await connection.getSignatureStatuses([signature], { searchTransactionHistory: true });
  const s = value[0];
  if (s?.err) return "failed";
  if (s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized")) return "confirmed";
  if (!s && height > lastValidBlockHeight) return "expired";
  return "pending";
}

/**
 * SOL the Slice wallet must hold for one of its own transactions, before it is built: worst-case
 * priority fee (the cap), rent for each account it creates, its rent-exempt minimum, the margin.
 */
export async function walletRequirement(connection: Connection, createdAccountSizes: number[]): Promise<number> {
  const rents = await Promise.all(createdAccountSizes.map((size) => connection.getMinimumBalanceForRentExemption(size)));
  const payerRentExemptMinimum = await connection.getMinimumBalanceForRentExemption(0);
  return solRequirement({
    signatures: 1,
    computeUnitLimit: 1_000_000,
    microLamportsPerComputeUnit: PRIORITY_FEE_CAP_LAMPORTS,
    createdAccountRents: rents,
    payerRentExemptMinimum,
  }).total;
}
