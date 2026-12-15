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
import { DEBUG_VARIANTS, instructionBytes, type DebugVariantId, type DebugVariantResult, type RouteDiagnostics, type SizeDiagnostics } from "@/lib/debug-phantom";
import { isBlockedVenue, routeHops, TIER_LABELS, type RouteHop, type RoutingTier } from "@/lib/swap-routing";
import { WRAPPED_SOL_MINT } from "@/lib/server/coingecko";
import { memoFor } from "@/lib/payment-verdict";
import { TEST_PRICE_USD, USDC_DECIMALS, USDC_MINT } from "@/lib/payment";
import { newReferenceId } from "@/lib/reference-id";
import { withinSafeSize } from "@/lib/tx-limits";
import { usdToUsdcRaw } from "@/lib/units";
import { sliceWalletAddress } from "@/lib/server/env";
import { buildPaymentTransaction, describeInput, payerBalanceRaw, routeSwap, SWAP_MAX_BYTES, toPaymentError, type InputToken, type SwapRouting } from "@/lib/server/pay";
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

/** How a variant's transaction pays: a USDC transfer, or a Jupiter swap with its routing. */
type RouteInfo =
  | { kind: "transfer" }
  | { kind: "swap"; tier: RoutingTier | "venue"; tierLabel: string; mayWarnInPhantom: boolean; jupiterQuotes: number; hops: RouteHop[]; amounts: { in: string; out: string } };

type Ctx = { payer: PublicKey; slice: PublicKey; input: InputToken };

/**
 * The route and the token accounts the transaction creates, closes, wraps or unwraps, read from its
 * instructions (what Jupiter's program does inside its own instruction is not visible here).
 */
function diagnose(tx: VersionedTransaction, key: (i: number) => string, ctx: Ctx, info: RouteInfo): RouteDiagnostics {
  const m = tx.message;
  const viaLookup = m.addressTableLookups.reduce((sum, l) => sum + l.writableIndexes.length + l.readonlyIndexes.length, 0);
  const payer = ctx.payer.toBase58();
  const slice = ctx.slice.toBase58();
  const payerWsol = new Set([
    associatedTokenAddress(ctx.payer, new PublicKey(WRAPPED_SOL_MINT)).toBase58(),
  ]);
  const mintName = (mint: string) => (mint === WRAPPED_SOL_MINT ? "wrapped SOL" : mint === USDC_MINT ? "USDC" : mint === ctx.input.mint ? ctx.input.symbol : `${mint.slice(0, 4)}…`);
  const ownerName = (owner: string) => (owner === payer ? "your" : owner === slice ? "Slice's" : `${owner.slice(0, 4)}…'s`);
  const creates: string[] = [];
  const closes: string[] = [];
  let wrapsSol = false;
  let unwrapsSol = false;
  for (const ix of m.compiledInstructions) {
    const program = PROGRAM_NAMES[key(ix.programIdIndex)];
    const acct = (i: number) => key(ix.accountKeyIndexes[i]);
    const op = ix.data[0];
    if (program === "AssociatedToken" && ix.accountKeyIndexes.length >= 4) {
      const [ata, owner, mint] = [acct(1), acct(2), acct(3)];
      if (mint === WRAPPED_SOL_MINT && owner === payer) payerWsol.add(ata);
      creates.push(`${ownerName(owner)} ${mintName(mint)} account${op === 1 ? " (if missing)" : ""}`);
    }
    if ((program === "Token" || program === "Token-2022") && op === 17) wrapsSol = true; // SyncNative
    if ((program === "Token" || program === "Token-2022") && op === 9) {
      const account = acct(0);
      if (payerWsol.has(account)) unwrapsSol = true;
      closes.push(payerWsol.has(account) ? "your wrapped SOL account" : `account ${account.slice(0, 4)}…${account.slice(-4)}`);
    }
    if (program === "System" && Buffer.from(ix.data).readUInt32LE(0) === 2 && payerWsol.has(acct(1))) wrapsSol = true;
  }
  return {
    kind: info.kind,
    tier: info.kind === "swap" ? info.tier : null,
    tierLabel: info.kind === "swap" ? info.tierLabel : null,
    mayWarnInPhantom: info.kind === "swap" ? info.mayWarnInPhantom : false,
    jupiterQuotes: info.kind === "swap" ? info.jupiterQuotes : null,
    amounts: info.kind === "swap" ? info.amounts : null,
    hops: info.kind === "swap" ? info.hops : [],
    accounts: { total: m.staticAccountKeys.length + viaLookup, static: m.staticAccountKeys.length, viaLookup },
    wrapsSol,
    unwrapsSol,
    creates,
    closes,
  };
}

/** Where the transaction's bytes go: static keys, lookup table keys, each instruction. */
function sizeOf(tx: VersionedTransaction): SizeDiagnostics {
  const m = tx.message;
  return {
    bytes: tx.serialize().length,
    staticKeys: m.staticAccountKeys.length,
    lookupKeys: m.addressTableLookups.reduce((sum, l) => sum + l.writableIndexes.length + l.readonlyIndexes.length, 0),
    lookupTables: m.addressTableLookups.length,
    instructionBytes: m.compiledInstructions.map((ix) => instructionBytes(ix.accountKeyIndexes.length, ix.data.length)),
  };
}

/** Fresh blockhash, compile, simulate (sigVerify false, own blockhash). Never throws on a failed simulation. */
async function finish(built: BuiltTransaction, ctx: Ctx, info: RouteInfo, base: Omit<DebugVariantResult, "buildable">): Promise<DebugVariantResult> {
  const { payer } = ctx;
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
  const key = (i: number) => keys.get(i)!.toBase58();
  return {
    ...base,
    buildable: true,
    transaction: Buffer.from(tx.serialize()).toString("base64"),
    version: 0,
    bytes: tx.serialize().length,
    signers: m.header.numRequiredSignatures,
    feePayerIsUser: m.staticAccountKeys[0].equals(payer),
    lookupTables: m.addressTableLookups.length,
    instructions: m.compiledInstructions.map((ix) => describe(ix, key)),
    route: diagnose(tx, key, ctx, info),
    size: sizeOf(tx),
    simulation: { ok: !sim.value.err, err: sim.value.err ? JSON.stringify(sim.value.err) : null, unitsConsumed: sim.value.unitsConsumed ?? null, logs: (sim.value.logs ?? []).slice(-8) },
  };
}

/** The production swap (sized like /api/pay/prepare) to a USDC account, for one Jupiter size target. */
async function swapTo(input: InputToken, usdcDueRaw: bigint, payer: PublicKey, destination: PublicKey, maxBytes: number) {
  const routed = await routeSwap(input, TEST_PRICE_USD, usdcDueRaw, payer.toBase58(), destination.toBase58(), maxBytes);
  const swap = routed.build;
  const ixs = [
    ...swap.setupInstructions.map(fromJupiter),
    fromJupiter(swap.swapInstruction),
    ...(swap.cleanupInstruction ? [fromJupiter(swap.cleanupInstruction)] : []),
    ...swap.otherInstructions.map(fromJupiter),
  ];
  return { swap, routed, ixs, alts: lookupTables(swap.addressesByLookupTableAddress) };
}

/** Builds one variant for a payer and pay token. */
export async function buildDebugVariant(variant: DebugVariantId, mint: string, payer: PublicKey, venue?: string): Promise<DebugVariantResult> {
  const def = DEBUG_VARIANTS.find((d) => d.id === variant)!;
  const base = { variant, label: def.label, description: def.description, ...(variant === "V" ? { venue } : {}) };
  if (variant === "V" && !venue) return { ...base, buildable: false, reason: "Pick a venue for variant V." };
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

  const ctx: Ctx = { payer, slice, input };
  let built: BuiltTransaction | null = null;
  let info: RouteInfo = { kind: "transfer" };
  if (variant === "A" || variant === "V" || variant === "E" || variant === "F") {
    // The production builder itself (buildPaymentTransaction), so A can never drift from what
    // /api/pay/prepare builds. V forces it through one venue; E and F change one thing on top of A.
    if (variant === "V" && isUsdc) return { ...base, buildable: false, reason: "Pick a token other than USDC: a USDC payment is a transfer, with no venue." };
    try {
      const routing: SwapRouting = variant === "V" ? { venue: venue! } : { tiers: "auto" };
      const payment = await buildPaymentTransaction({ mint, payer, usdDue: TEST_PRICE_USD, usdcDueRaw, refId: newReferenceId(), routing });
      built = payment.built;
      if (payment.route.kind === "jupiter") {
        const r = payment.route;
        info = { kind: "swap", tier: r.tier, tierLabel: r.tierLabel, mayWarnInPhantom: r.mayWarnInPhantom, jupiterQuotes: r.jupiterQuotes, hops: r.hops, amounts: { in: payment.payRaw.toString(), out: r.expectedUsdcOutRaw } };
      }
    } catch (e) {
      const pe = toPaymentError(e);
      if (pe) return { ...base, buildable: false, reason: pe.code === "no_route" && variant === "V" ? `${venue} has no route for this token.` : `${pe.code}: ${pe.message}` };
      throw e;
    }
    if (variant === "E") built = { ...built, instructions: built.instructions.filter((ix) => !ix.programId.equals(MEMO_PROGRAM_ID)) };
  }

  // C, D and G are assembled here (as /api/pay/prepare: a route of at most 900 bytes, then 750,
  // keeping the first within the 1032-byte safe size), through the same buildAndSimulate.
  const assemble = async (maxBytes: number): Promise<{ instructions: TransactionInstruction[]; alts: AddressLookupTableAccount[]; suggestions: number[]; info: RouteInfo }> => {
    if (variant === "C") return { instructions: [...createSliceUsdc, payUsdc, memo], alts: [], suggestions: [], info: { kind: "transfer" } };
    const s = await swapTo(input, usdcDueRaw, payer, payerUsdc, maxBytes);
    const ownAta = createAtaIdempotentIx(payer, payerUsdc, payer, USDC);
    const hops = routeHops(s.swap.routePlan);
    return {
      instructions: variant === "D" ? [ownAta, ...createSliceUsdc, ...s.ixs, payUsdc, memo] : [ownAta, ...s.ixs],
      alts: s.alts,
      suggestions: [recommendedComputeUnitPrice(s.swap)],
      info: {
        kind: "swap",
        tier: s.routed.tier,
        tierLabel: s.routed.tier === "venue" ? "forced venue" : TIER_LABELS[s.routed.tier],
        mayWarnInPhantom: s.routed.tier === 3 || hops.some((h) => isBlockedVenue(h.label)),
        jupiterQuotes: s.routed.quotes,
        hops,
        amounts: { in: s.swap.inAmount, out: s.swap.outAmount },
      },
    };
  };
  for (const maxBytes of built ? [] : SWAP_MAX_BYTES) {
    const { instructions, alts, suggestions, info: assembled } = await assemble(maxBytes);
    info = assembled;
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
  const result = await finish(built, ctx, info, base);
  if (result.bytes != null && !withinSafeSize(result.bytes)) result.reason = `Larger than the 1032-byte safe size (${result.bytes} bytes).`;
  return result;
}
