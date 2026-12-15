// Builds the /debug/phantom transaction variants: a $0.02 Nike test payment through the same
// builder as /api/pay/prepare, with one thing changed per variant. Builds and simulates only:
// nothing is signed or sent here, and no quote reference, boost hold or order is created.
import "server-only";
import {
  ComputeBudgetProgram,
  PublicKey,
  TransactionMessage,
  VersionedTransaction,
  type AddressLookupTableAccount,
  type TransactionInstruction,
} from "@solana/web3.js";
import { DEBUG_VARIANTS, type DebugVariantId, type DebugVariantResult } from "@/lib/debug-phantom";
import { memoFor } from "@/lib/payment-verdict";
import { TEST_PRICE_USD, USDC_DECIMALS, USDC_MINT } from "@/lib/payment";
import { newReferenceId } from "@/lib/reference-id";
import { withinSafeSize } from "@/lib/tx-limits";
import { usdToUsdcRaw } from "@/lib/units";
import { sliceWalletAddress } from "@/lib/server/env";
import { buildPaymentTransaction, describeInput, payerBalanceRaw, sizeSwap, SWAP_MAX_BYTES, toPaymentError, type InputToken } from "@/lib/server/pay";
import { rpc } from "@/lib/server/solana-balances";
import {
  accountExists,
  associatedTokenAddress,
  buildAndSimulate,
  createAtaIdempotentIx,
  fromJupiter,
  lookupTables,
  memoIx,
  MEMO_PROGRAM_ID,
  recentPriorityFee,
  SimulationError,
  transferCheckedIx,
  writableAccounts,
  type BuiltTransaction,
} from "@/lib/server/solana-tx";
import { recommendedComputeUnitPrice } from "@/lib/server/jupiter";

const USDC = new PublicKey(USDC_MINT);
const PROGRAM_NAMES: Record<string, string> = {
  ComputeBudget111111111111111111111111111111: "ComputeBudget",
  MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr: "Memo",
  ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL: "AssociatedToken",
  TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA: "Token",
  TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb: "Token-2022",
  "11111111111111111111111111111111": "System",
  JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4: "Jupiter v6",
};

/** What Phantom would need for variant B, and why it cannot be built here. */
export const V1_UNAVAILABLE =
  "Not buildable with the installed libraries: @solana/web3.js 1.99.0 can read v1 messages but cannot serialize them " +
  '("Serialization of version 1 transaction messages is not supported"). Needed: @solana/kit 8.x (createTransactionMessage({ version: 1 }) ' +
  "with setTransactionMessageComputeUnitLimit, setTransactionMessagePriorityFeeLamports and the loaded account data limit), and signing the " +
  "raw v1 bytes through the wallet's Wallet Standard solana:signTransaction feature (web3.js VersionedTransaction cannot hold v1). v1 has no " +
  "address lookup tables, so every Jupiter route account must be inline (at most 64).";

function describe(ix: { programIdIndex: number; accountKeyIndexes: number[]; data: Uint8Array }, key: (i: number) => string): string {
  const pid = key(ix.programIdIndex);
  const name = PROGRAM_NAMES[pid] ?? `${pid.slice(0, 8)}…`;
  const d = Buffer.from(ix.data);
  if (name === "ComputeBudget") {
    if (d[0] === 2) return `ComputeBudget.SetComputeUnitLimit(${d.readUInt32LE(1)})`;
    if (d[0] === 3) return `ComputeBudget.SetComputeUnitPrice(${d.readBigUInt64LE(1)} micro-lamports)`;
    if (d[0] === 4) return `ComputeBudget.SetLoadedAccountsDataSizeLimit(${d.readUInt32LE(1)} bytes)`;
  }
  if (name === "Memo") return `Memo "${d.toString("utf8")}" (${d.length} bytes)`;
  if (name === "AssociatedToken") return d[0] === 1 ? "AssociatedToken.CreateIdempotent" : "AssociatedToken";
  if (name === "Token") return `Token.${({ 12: "TransferChecked", 3: "Transfer", 9: "CloseAccount", 17: "SyncNative" } as Record<number, string>)[d[0]] ?? `op ${d[0]}`}`;
  if (name === "System") return `System.${({ 2: "Transfer", 0: "CreateAccount" } as Record<number, string>)[d.readUInt32LE(0)] ?? "op"}`;
  return `${name} (${ix.accountKeyIndexes.length} accounts, ${d.length} bytes of data)`;
}

/** Fresh blockhash, compile, simulate (sigVerify false, own blockhash). Never throws on a failed simulation. */
async function finish(built: BuiltTransaction, payer: PublicKey, base: Omit<DebugVariantResult, "buildable">): Promise<DebugVariantResult> {
  const { blockhash } = await rpc().getLatestBlockhash("confirmed");
  const tx = new VersionedTransaction(
    new TransactionMessage({ payerKey: built.feePayer, recentBlockhash: blockhash, instructions: built.instructions }).compileToV0Message(built.alts),
  );
  let sim = await rpc().simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: false, commitment: "confirmed" });
  if (JSON.stringify(sim.value.err ?? "").includes("BlockhashNotFound")) {
    sim = await rpc().simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" });
  }
  const m = tx.message;
  const keys = m.getAccountKeys({ addressLookupTableAccounts: built.alts });
  return {
    ...base,
    buildable: true,
    transaction: Buffer.from(tx.serialize()).toString("base64"),
    version: 0,
    bytes: tx.serialize().length,
    signers: m.header.numRequiredSignatures,
    feePayerIsUser: m.staticAccountKeys[0].equals(payer),
    lookupTables: m.addressTableLookups.length,
    instructions: m.compiledInstructions.map((ix) => describe(ix, (i) => keys.get(i)!.toBase58())),
    simulation: { ok: !sim.value.err, err: sim.value.err ? JSON.stringify(sim.value.err) : null, unitsConsumed: sim.value.unitsConsumed ?? null, logs: (sim.value.logs ?? []).slice(-8) },
  };
}

/** The production swap (sized like /api/pay/prepare) to a USDC account, for one Jupiter size target. */
async function swapTo(input: InputToken, usdcDueRaw: bigint, payer: PublicKey, destination: PublicKey, maxBytes: number) {
  const swap = await sizeSwap(input, TEST_PRICE_USD, usdcDueRaw, payer.toBase58(), destination.toBase58(), maxBytes);
  const ixs = [
    ...swap.setupInstructions.map(fromJupiter),
    fromJupiter(swap.swapInstruction),
    ...(swap.cleanupInstruction ? [fromJupiter(swap.cleanupInstruction)] : []),
    ...swap.otherInstructions.map(fromJupiter),
  ];
  return { swap, ixs, alts: lookupTables(swap.addressesByLookupTableAddress) };
}

/** Builds one variant for a payer and pay token. */
export async function buildDebugVariant(variant: DebugVariantId, mint: string, payer: PublicKey): Promise<DebugVariantResult> {
  const def = DEBUG_VARIANTS.find((d) => d.id === variant)!;
  const base = { variant, label: def.label, description: def.description };
  if (variant === "B") return { ...base, buildable: false, reason: V1_UNAVAILABLE };

  const usdcDueRaw = usdToUsdcRaw(TEST_PRICE_USD); // $0.02 test charge (Nike card)
  const slice = new PublicKey(sliceWalletAddress());
  const sliceUsdc = associatedTokenAddress(slice, USDC);
  const payerUsdc = associatedTokenAddress(payer, USDC);
  const createSliceUsdc = (await accountExists(sliceUsdc)) ? [] : [createAtaIdempotentIx(payer, sliceUsdc, slice, USDC)];
  const memo = memoIx(memoFor(newReferenceId()));
  const input = await describeInput(mint);
  const isUsdc = mint === USDC_MINT;
  const payUsdc = transferCheckedIx(payerUsdc, USDC, sliceUsdc, payer, usdcDueRaw, USDC_DECIMALS);
  if ((variant === "D" || variant === "G") && isUsdc) return { ...base, buildable: false, reason: "Pick a token other than USDC: this variant swaps into USDC." };

  if ((variant === "C" || isUsdc) && (await payerBalanceRaw(payer, await describeInput(USDC_MINT))) < usdcDueRaw) {
    return { ...base, buildable: false, reason: "This wallet does not hold $0.02 of USDC." };
  }

  let built: BuiltTransaction | null = null;
  if (variant === "A" || variant === "E" || variant === "F") {
    // The production builder itself (buildPaymentTransaction), so A can never drift from what
    // /api/pay/prepare builds. E and F change one thing on top of it.
    try {
      built = (await buildPaymentTransaction({ mint, payer, usdDue: TEST_PRICE_USD, usdcDueRaw, refId: newReferenceId() })).built;
    } catch (e) {
      const pe = toPaymentError(e);
      if (pe) return { ...base, buildable: false, reason: `${pe.code}: ${pe.message}` };
      throw e;
    }
    if (variant === "E") built = { ...built, instructions: built.instructions.filter((ix) => !ix.programId.equals(MEMO_PROGRAM_ID)) };
  }

  // C, D and G are assembled here (as /api/pay/prepare: a route of at most 900 bytes, then 750,
  // keeping the first within the 1032-byte safe size), through the same buildAndSimulate.
  const assemble = async (maxBytes: number): Promise<{ instructions: TransactionInstruction[]; alts: AddressLookupTableAccount[]; suggestions: number[] }> => {
    if (variant === "C") return { instructions: [...createSliceUsdc, payUsdc, memo], alts: [], suggestions: [] };
    const s = await swapTo(input, usdcDueRaw, payer, payerUsdc, maxBytes);
    const ownAta = createAtaIdempotentIx(payer, payerUsdc, payer, USDC);
    return { instructions: variant === "D" ? [ownAta, ...createSliceUsdc, ...s.ixs, payUsdc, memo] : [ownAta, ...s.ixs], alts: s.alts, suggestions: [recommendedComputeUnitPrice(s.swap)] };
  };
  for (const maxBytes of built ? [] : SWAP_MAX_BYTES) {
    const { instructions, alts, suggestions } = await assemble(maxBytes);
    try {
      const rpcFee = await recentPriorityFee(writableAccounts(instructions));
      built = await buildAndSimulate({ feePayer: payer, instructions, priceSuggestions: [...suggestions, rpcFee], alts });
    } catch (e) {
      if (e instanceof SimulationError) return { ...base, buildable: false, reason: `Simulation failed: ${e.message}`, simulation: { ok: false, err: e.code, unitsConsumed: null, logs: e.logs.slice(-8) } };
      throw e;
    }
    if (withinSafeSize(built.bytes) || alts.length === 0) break;
  }
  if (!built) throw new Error("No transaction was built.");
  if (variant === "F") {
    // The tight-limit control: no SetLoadedAccountsDataSizeLimit, compute limit = used x 1.2 + 1,000.
    const previousLimit = Math.min(Math.ceil(built.unitsConsumed * 1.2) + 1_000, 1_400_000);
    const isBudget = (ix: TransactionInstruction, op: number) => ix.programId.equals(ComputeBudgetProgram.programId) && ix.data[0] === op;
    built = {
      ...built,
      instructions: built.instructions
        .filter((ix) => !isBudget(ix, 4))
        .map((ix) => (isBudget(ix, 2) ? ComputeBudgetProgram.setComputeUnitLimit({ units: previousLimit }) : ix)),
    };
  }
  const result = await finish(built, payer, base);
  if (result.bytes != null && !withinSafeSize(result.bytes)) result.reason = `Larger than the 1032-byte safe size (${result.bytes} bytes).`;
  return result;
}
