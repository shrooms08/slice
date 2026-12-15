// Payment: any token in, USDC out to Slice. Builds unsigned transactions and verifies confirmed
// ones. Never signs or sends: only the payer signs, in their own wallet.
import "server-only";
import {
  type AddressLookupTableAccount,
  PublicKey,
  type TokenBalance,
  type TransactionInstruction,
  VersionedTransaction,
} from "@solana/web3.js";
import { base58Encode } from "@/lib/base58";
import type { PrepareResponse, VerifyReason, VerifyResponse } from "@/lib/api-types";
import { ratesFor, type CatalogueItem } from "@/lib/catalogue";
import type { QuoteCashback } from "@/lib/orders/rate";
import { boostLedger } from "@/lib/server/boost";
import { quoteCashback as quoteBoost } from "@/lib/orders/boost";
import { QUOTE_TTL_MS, TEST_PRICE_USD, USDC_DECIMALS, USDC_MINT } from "@/lib/payment";
import { rawToUi, uiToRaw, usdToUsdcRaw } from "@/lib/units";
import { withinSafeSize } from "@/lib/tx-limits";
import {
  FIRST_MAX_BYTES,
  MAX_SIZE_ROUNDS,
  nextMaxBytes,
  rankCandidates,
  REFERENCE_MAX_BYTES,
  routeControls,
  routeHops,
  TARGET_TX_BYTES,
  type Candidate,
  type RoutingMode,
} from "@/lib/swap-routing";
import { sliceLookupTable } from "@/lib/server/slice-lookup-table";
import { shortenAddress } from "@/lib/format";
import { eurPerUsd, getCoinPrices, getOnchainPrices, getTokenInfo, SOL_COIN_ID, WRAPPED_SOL_MINT } from "@/lib/server/coingecko";
import { isTestMode, sliceWalletAddress } from "@/lib/server/env";
import { paymentVerdict } from "@/lib/payment-verdict";
import { requirementForTransaction } from "@/lib/server/fee-requirement";
import { affordability, lamportsToSol, type Requirement } from "@/lib/fee-requirement";
import { JupiterError, jupiterBuild, recommendedComputeUnitPrice, type JupiterBuild } from "@/lib/server/jupiter";
import {
  deploymentEnv,
  memoFor,
  newReferenceId,
  readReference,
  signReference,
  type QuoteReference,
} from "@/lib/server/quote-reference";
import { getMintInfo, rpc } from "@/lib/server/solana-balances";
import {
  accountExists,
  associatedTokenAddress,
  buildAndSimulate,
  createAtaIdempotentIx,
  fromJupiter,
  lookupTables,
  finalizeTransaction,
  MEMO_PROGRAM_ID,
  memoIx,
  recentPriorityFee,
  SimulationError,
  smallestCompile,
  writableAccounts,
  transferCheckedIx,
  type BuiltTransaction,
} from "@/lib/server/solana-tx";

/** Slippage allowed on the swap. The minimum output after slippage must still cover the USDC due. */
const SLIPPAGE_BPS = 50;
/** First guess at the input: the CoinGecko estimate plus slippage plus this margin. */
const SIZING_MARGIN = 0.005;
/** Accept a sized swap whose guaranteed minimum is between the USDC due and due * (1 + this). */
const MAX_OVERPAY = 0.02;
const MAX_SIZING_ATTEMPTS = 3;
/** Leave room for Slice's own instructions (compute limit, account creation, memo). */
export const SWAP_MAX_BYTES = [900, 750];

export class PaymentError extends Error {
  constructor(
    readonly code:
      | "token_not_priced"
      | "unknown_mint"
      | "no_route"
      | "insufficient_balance"
      | "price_moved"
      | "simulation_failed"
      | "transaction_too_large"
      | "jupiter_unavailable",
    message: string,
    readonly status = 422,
  ) {
    super(message);
    this.name = "PaymentError";
  }
}

export type InputToken = { mint: string; symbol: string; decimals: number; uiMultiplier: number; usdPerUi: number | null; isSol: boolean };

export async function describeInput(mint: string): Promise<InputToken> {
  if (mint === WRAPPED_SOL_MINT) {
    const coins = await getCoinPrices();
    return { mint, symbol: "SOL", decimals: 9, uiMultiplier: 1, usdPerUi: coins.prices[SOL_COIN_ID].usd, isSol: true };
  }
  const info = (await getMintInfo([mint])).get(mint);
  if (!info) throw new PaymentError("unknown_mint", "That address is not an SPL token mint.", 404);
  const [price, meta] = await Promise.all([
    getOnchainPrices([mint]).then((m) => m.get(mint) ?? null),
    getTokenInfo([mint]).then((m) => m.get(mint) ?? null).catch(() => null),
  ]);
  return {
    mint,
    symbol: mint === USDC_MINT ? "USDC" : (meta?.symbol ?? shortenAddress(mint)),
    decimals: info.decimals,
    uiMultiplier: info.uiMultiplier,
    // CoinGecko's onchain price is per raw whole token; per UI unit divides by the multiplier.
    usdPerUi: price ? price.usd / info.uiMultiplier : null,
    isSol: false,
  };
}

/** Raw balance the payer holds of a mint (native lamports for SOL). */
export async function payerBalanceRaw(payer: PublicKey, input: InputToken): Promise<bigint> {
  if (input.isSol) return BigInt(await rpc().getBalance(payer, "confirmed"));
  const { value } = await rpc().getParsedTokenAccountsByOwner(payer, { mint: new PublicKey(input.mint) }, "confirmed");
  return value.reduce((sum, a) => sum + BigInt(a.account.data.parsed?.info?.tokenAmount?.amount ?? "0"), 0n);
}

const noRouteToNull = (e: unknown): null => {
  if (e instanceof JupiterError && e.code === "no_route") return null;
  throw e;
};

/** First guess at the input for the USD due: the CoinGecko estimate plus slippage plus a margin. */
function startAmount(input: InputToken, usdDue: number): bigint {
  if (!input.usdPerUi) throw new PaymentError("token_not_priced", "This token has no reliable price, so it cannot be used to pay.");
  const amount = uiToRaw((usdDue / input.usdPerUi) * (1 + SLIPPAGE_BPS / 10_000 + SIZING_MARGIN), input.uiMultiplier, input.decimals);
  return amount > 0n ? amount : 1n;
}

/**
 * Sizes an ExactIn swap so its guaranteed minimum USDC output covers the amount due without
 * overpaying by more than MAX_OVERPAY. Jupiter's swap fails onchain below that minimum, so the
 * delivered amount can never be short. `first` is a quote already made for `start`.
 */
async function sizeQuote(quote: (amount: bigint) => Promise<JupiterBuild>, start: bigint, usdcDueRaw: bigint, first?: JupiterBuild): Promise<JupiterBuild> {
  let amount = start;
  for (let attempt = 1; attempt <= MAX_SIZING_ATTEMPTS; attempt++) {
    const build = attempt === 1 && first ? first : await quote(amount);
    const minOut = BigInt(build.otherAmountThreshold);
    if (minOut <= 0n) throw new PaymentError("no_route", "No route for this token");
    if (withinOverpay(minOut, usdcDueRaw)) return build;
    // Rescale the input by the shortfall or surplus, aiming slightly above the amount due.
    const target = usdcDueRaw + usdcDueRaw / 400n; // +0.25%
    amount = (amount * target + minOut - 1n) / minOut;
  }
  throw new PaymentError("price_moved", "The price is moving too fast to quote. Try again.");
}

const withinOverpay = (minOut: bigint, usdcDueRaw: bigint) =>
  minOut >= usdcDueRaw && minOut <= usdcDueRaw + (usdcDueRaw * BigInt(Math.round(MAX_OVERPAY * 10_000))) / 10_000n;

const jupiterQuote = (input: InputToken, taker: string, destination: string, mode: RoutingMode, maxBytes: number, amount: bigint) =>
  jupiterBuild({
    inputMint: input.mint,
    outputMint: USDC_MINT,
    amount,
    taker,
    slippageBps: SLIPPAGE_BPS,
    destinationTokenAccount: destination,
    maxBytes,
    ...routeControls(mode),
  });

/**
 * A sized swap into `destination` at one Jupiter size target: the allow-list first, unrestricted
 * routing when it has no route. Used by the /debug/phantom variants that assemble their own
 * transaction (C, D, G); payments use buildPaymentTransaction.
 */
export async function sizeSwap(
  input: InputToken,
  usdDue: number,
  usdcDueRaw: bigint,
  taker: string,
  destination: string,
  maxBytes: number,
): Promise<{ build: JupiterBuild; mode: RoutingMode }> {
  const start = startAmount(input, usdDue);
  for (const mode of ["conservative", "unrestricted"] as const) {
    const build = await sizeQuote((amount) => jupiterQuote(input, taker, destination, mode, maxBytes, amount), start, usdcDueRaw).catch(noRouteToNull);
    if (build) return { build, mode };
  }
  throw new JupiterError("No route for this token", "no_route");
}

/** A payment transaction Slice could build around one Jupiter swap, with its exact final size. */
type SwapCandidate = Candidate & { swap: JupiterBuild; instructions: TransactionInstruction[]; alts: AddressLookupTableAccount[] };

/**
 * Builds the candidates for a swap payment, all quoted for the same input so their outputs compare
 * cost. Round 1: a small swap (FIRST_MAX_BYTES) under each routing mode. The reference, an
 * unrestricted swap at REFERENCE_MAX_BYTES, is added when no small route exists (the fallback) or
 * when the best small one pays more than MAX_OVERPAY below the market value of the input at the
 * CoinGecko price (`fairOutRaw`), so a small route never costs the buyer more than the margin. Each
 * candidate's final size is measured exactly: Slice's instructions around the swap, compiled with
 * Jupiter's lookup tables, and with Slice's own table too when that is smaller. Then, while no
 * affordable candidate is within the target, a smaller swap is requested from the routing that gave
 * the smallest one (stepping maxBytes down); "smallest" asks every routing and keeps stepping down
 * until Jupiter has no smaller route. Jupiter calls are paced (2 seconds apart without an API key),
 * so a payment makes 2 to 3 of them.
 */
async function swapCandidates(opts: {
  input: InputToken;
  start: bigint;
  /** USDC (raw) the input is worth at the CoinGecko price. */
  fairOutRaw: bigint;
  payer: PublicKey;
  destination: PublicKey;
  around: (swap: JupiterBuild) => TransactionInstruction[];
  modes: RoutingMode[];
  smallest: boolean;
  sliceAlt: AddressLookupTableAccount | null;
}): Promise<SwapCandidate[]> {
  const { input, start, payer, modes, smallest, sliceAlt } = opts;
  const quote = (mode: RoutingMode, maxBytes: number) =>
    jupiterQuote(input, payer.toBase58(), opts.destination.toBase58(), mode, maxBytes, start).catch(noRouteToNull);
  const all: SwapCandidate[] = [];
  const add = (mode: RoutingMode, maxBytes: number, swap: JupiterBuild | null) => {
    if (!swap) return false;
    const instructions = opts.around(swap);
    const jupiterAlts = lookupTables(swap.addressesByLookupTableAddress);
    const sized = smallestCompile(payer, instructions, sliceAlt ? [jupiterAlts, [...jupiterAlts, sliceAlt]] : [jupiterAlts]);
    if (!sized) return false;
    all.push({ mode, maxBytes, outAmount: BigInt(swap.outAmount), bytes: sized.bytes, swap, instructions, alts: sized.alts });
    return true;
  };

  let level = FIRST_MAX_BYTES;
  let live: RoutingMode[] = [];
  for (const mode of modes) if (add(mode, level, await quote(mode, level))) live.push(mode);
  const bestOut = all.reduce((m, c) => (c.outAmount > m ? c.outAmount : m), 0n);
  const marginBps = BigInt(Math.round(MAX_OVERPAY * 10_000));
  if (smallest || bestOut * (10_000n + marginBps) < opts.fairOutRaw * 10_000n) {
    add("unrestricted", REFERENCE_MAX_BYTES, await quote("unrestricted", REFERENCE_MAX_BYTES));
  }

  for (let round = 2; round <= (smallest ? MAX_SIZE_ROUNDS + 2 : MAX_SIZE_ROUNDS) && live.length; round++) {
    if (!smallest && rankCandidates(all, TARGET_TX_BYTES, MAX_OVERPAY)[0]?.withinTarget) break;
    const atLevel = all.filter((c) => c.maxBytes === level).map((c) => c.bytes);
    if (!atLevel.length) break;
    const least = Math.min(...atLevel);
    // "smallest" steps down 20 bytes at a time: Jupiter's routes appear and vanish unevenly with size.
    const next = nextMaxBytes(level, least, smallest ? least - 20 : TARGET_TX_BYTES);
    if (next == null) break;
    const leader = all.find((c) => c.maxBytes === level && c.bytes === least)!.mode;
    const stillLive: RoutingMode[] = [];
    for (const mode of smallest ? live : [leader]) if (add(mode, next, await quote(mode, next))) stillLive.push(mode);
    live = stillLive;
    level = next;
  }
  return all;
}

/**
 * The cashback a quote promises: the item's base rate, plus its boost if the boost ledger can hold
 * the whole boost for this wallet (pool budget and monthly cap). If the ledger cannot be reached,
 * the quote promises the base rate only; the payment itself is never blocked by it.
 */
async function quoteCashback(itemId: string, refId: string, payer: string, usdDue: number, exp: number): Promise<QuoteCashback> {
  try {
    return await quoteBoost(boostLedger(), { itemId, refId, payer, usdDue, exp });
  } catch (e) {
    console.error(`[pay/prepare] boost ledger unavailable, base rate only: ${e instanceof Error ? e.message : e}`);
    return { base: ratesFor(itemId).baseRate, boost: 0, boostUsd: 0 };
  }
}

export type PaymentBuild = {
  built: BuiltTransaction;
  alts: AddressLookupTableAccount[];
  payRaw: bigint;
  route: PrepareResponse["route"];
  /** Final serialized size against the target, and whether Slice's own lookup table was used. */
  size: PrepareResponse["size"];
  createsSliceUsdcAccount: boolean;
  input: InputToken;
};

/**
 * Builds the payment transaction for a payer and pay token: the instructions (Slice's USDC account
 * if missing, a USDC transfer or the Jupiter swap into Slice's USDC account, the memo), its limits
 * and the probe simulation. Shared by /api/pay/prepare and /debug/phantom variant A, so the two can
 * never drift apart. Not final yet: /api/pay/prepare passes it to finalizeTransaction last.
 *
 * A swap payment is the smallest candidate (see swapCandidates) whose cost stays within the
 * overpay margin of the cheapest one; routing mode only breaks ties. When none reaches
 * TARGET_TX_BYTES, the smallest is used and recorded as over target.
 */
export async function buildPaymentTransaction({
  mint,
  payer,
  usdDue,
  usdcDueRaw,
  refId,
  routing = "auto",
  size = "target",
}: {
  mint: string;
  payer: PublicKey;
  usdDue: number;
  usdcDueRaw: bigint;
  refId: string;
  /** Production uses "auto" (both routings compete); /debug/phantom variant U passes "unrestricted". */
  routing?: "auto" | "unrestricted";
  /** Production stops at the first round that reaches the target; /debug/phantom variant S asks for "smallest". */
  size?: "target" | "smallest";
}): Promise<PaymentBuild> {
  const slice = new PublicKey(sliceWalletAddress());
  const usdcMint = new PublicKey(USDC_MINT);
  const sliceUsdc = associatedTokenAddress(slice, usdcMint);
  const [sliceUsdcExists, sliceAlt, input] = await Promise.all([accountExists(sliceUsdc), sliceLookupTable(), describeInput(mint)]);
  const createsSliceUsdcAccount = !sliceUsdcExists;
  const createAta: TransactionInstruction[] = createsSliceUsdcAccount
    ? [createAtaIdempotentIx(payer, sliceUsdc, slice, usdcMint)]
    : [];
  const memo = memoIx(memoFor(refId));
  const sizeOf = (bytes: number): PrepareResponse["size"] => ({ bytes, target: TARGET_TX_BYTES, overTarget: bytes > TARGET_TX_BYTES, sliceLookupTable: false });

  if (mint === USDC_MINT) {
    const payRaw = usdcDueRaw;
    await assertTokenBalance(payer, input, payRaw);
    const payerUsdc = associatedTokenAddress(payer, usdcMint);
    const instructions = [
      ...createAta,
      transferCheckedIx(payerUsdc, usdcMint, sliceUsdc, payer, usdcDueRaw, USDC_DECIMALS),
      memo,
    ];
    const alts = smallestCompile(payer, instructions, sliceAlt ? [[], [sliceAlt]] : [[]])?.alts ?? [];
    const rpcFee = await recentPriorityFee(writableAccounts(instructions));
    const built = await simulateOrExplain(() => buildAndSimulate({ feePayer: payer, instructions, priceSuggestions: [rpcFee], alts }));
    return { built, alts, payRaw, route: { kind: "transfer" }, size: { ...sizeOf(built.bytes), sliceLookupTable: alts.length > 0 }, createsSliceUsdcAccount, input };
  }

  const around = (swap: JupiterBuild) => [
    ...createAta,
    ...swap.setupInstructions.map(fromJupiter),
    fromJupiter(swap.swapInstruction),
    ...(swap.cleanupInstruction ? [fromJupiter(swap.cleanupInstruction)] : []),
    ...swap.otherInstructions.map(fromJupiter),
    memo,
  ];
  const modes: RoutingMode[] = routing === "unrestricted" ? ["unrestricted"] : ["conservative", "unrestricted"];
  const start = startAmount(input, usdDue);
  // What `start` is worth at the CoinGecko price: the amount due plus the slippage and sizing margin.
  const fairOutRaw = (usdcDueRaw * BigInt(Math.round((1 + SLIPPAGE_BPS / 10_000 + SIZING_MARGIN) * 1_000_000))) / 1_000_000n;
  // A price move between Jupiter's quote and our simulation fails the swap's slippage check:
  // gather fresh candidates once before giving up.
  for (let gather = 1; ; gather++) {
    const all = await swapCandidates({ input, start, fairOutRaw, payer, destination: sliceUsdc, around, modes, smallest: size === "smallest", sliceAlt });
    const ranked = rankCandidates(all, TARGET_TX_BYTES, MAX_OVERPAY);
    if (!ranked.length) throw new JupiterError("No route for this token", "no_route");
    let lastError: unknown = null;
    // The preferred candidate; the next ones only if it fails in simulation for another reason
    // than price or balance (an unusual venue can).
    for (const c of ranked.slice(0, 3)) {
      let { swap, instructions, alts, bytes } = c;
      if (!withinOverpay(BigInt(swap.otherAmountThreshold), usdcDueRaw)) {
        // The price estimate was off: resize the input under the same routing and size target.
        const resized = await sizeQuote((amount) => jupiterQuote(input, payer.toBase58(), sliceUsdc.toBase58(), c.mode, c.maxBytes, amount), start, usdcDueRaw, swap).catch(noRouteToNull);
        if (!resized) continue; // No route at the new amount: the next candidate.
        swap = resized;
        instructions = around(swap);
        const jupiterAlts = lookupTables(swap.addressesByLookupTableAddress);
        const sized = smallestCompile(payer, instructions, sliceAlt ? [jupiterAlts, [...jupiterAlts, sliceAlt]] : [jupiterAlts]);
        if (!sized) continue;
        ({ alts, bytes } = sized);
      }
      await assertTokenBalance(payer, input, BigInt(swap.inAmount));
      try {
        // Priority fee from current conditions: Jupiter's recommendation and recent RPC fees for
        // the accounts this swap writes to. Jupiter's own compute budget instructions are replaced.
        const rpcFee = await recentPriorityFee(writableAccounts(instructions));
        const built = await simulateOrExplain(() =>
          buildAndSimulate({ feePayer: payer, instructions, priceSuggestions: [recommendedComputeUnitPrice(swap), rpcFee], alts }),
        );
        if (built.bytes !== bytes) console.warn(`[pay] size estimate ${bytes} differs from the built ${built.bytes} bytes`);
        const route: PrepareResponse["route"] = {
          kind: "jupiter",
          minUsdcOutRaw: swap.otherAmountThreshold,
          expectedUsdcOutRaw: swap.outAmount,
          slippageBps: swap.slippageBps,
          priceImpactPct: Number(swap.priceImpactPct) * 100,
          venues: [...new Set(swap.routePlan.map((r) => r.swapInfo.label).filter((l): l is string => !!l))],
          routing: c.mode,
          maxBytes: c.maxBytes,
          extraCostBps: c.extraCostBps,
          candidates: all.length,
          hops: routeHops(swap.routePlan),
        };
        const usesSliceAlt = !!sliceAlt && alts.includes(sliceAlt);
        return { built, alts, payRaw: BigInt(swap.inAmount), route, size: { ...sizeOf(built.bytes), sliceLookupTable: usesSliceAlt }, createsSliceUsdcAccount, input };
      } catch (e) {
        if (e instanceof PaymentError && e.code === "simulation_failed") {
          lastError = e;
          continue;
        }
        if (e instanceof PaymentError && e.code === "price_moved" && gather === 1) {
          lastError = e;
          break;
        }
        throw e;
      }
    }
    if (!(lastError instanceof PaymentError && lastError.code === "price_moved" && gather === 1)) {
      throw lastError ?? new PaymentError("transaction_too_large", "This token's route is too large for one transaction.");
    }
  }
}

export type PrepareInput = { item: CatalogueItem; packageValue: number; mint: string; payer: PublicKey };

export async function preparePayment({ item, packageValue, mint, payer }: PrepareInput): Promise<PrepareResponse> {
  const testMode = isTestMode();
  const coins = await getCoinPrices();
  const { currency } = item.bitrefill;
  const usdDue = testMode ? TEST_PRICE_USD : currency === "USD" ? packageValue : packageValue / eurPerUsd(coins);
  const usdcDueRaw = usdToUsdcRaw(usdDue);

  const refId = newReferenceId();
  const { built, alts, payRaw, route, size, createsSliceUsdcAccount, input } = await buildPaymentTransaction({ mint, payer, usdDue, usdcDueRaw, refId });

  // SOL needed besides the amount paid, computed from this exact transaction. The simulation
  // above already passed; this adds the payer's rent-exempt minimum and the safety margin.
  const solRequirement = await requirementForTransaction(built.transaction, alts, payer);
  await assertSolRequirement(payer, input, payRaw, solRequirement);

  if (!withinSafeSize(built.bytes)) throw new PaymentError("transaction_too_large", "This payment is too large for one transaction.");

  const now = Date.now();
  const exp = now + QUOTE_TTL_MS;
  // Cashback rate, locked into this quote: the base rate, plus the boost when the pool covers all
  // of it and this wallet is under its monthly cap. The boost is held under the quote id now.
  const cb = await quoteCashback(item.id, refId, payer.toBase58(), usdDue, exp);

  // Last, after every other step: a fresh blockhash and a simulation of the exact bytes the wallet
  // will be asked to sign (Phantom shows a warning when it cannot simulate a transaction).
  const final = await simulateOrExplain(() => finalizeTransaction(built));

  console.log(
    `[pay/prepare] ref=${refId} payer=${shortenAddress(payer.toBase58())} pay=${payRaw} raw ${input.symbol} usdcDue=${usdcDueRaw} ` +
      `route=${route.kind}${route.kind === "jupiter" ? ` routing=${route.routing} maxBytes=${route.maxBytes} venues=${route.venues.join("+")}` : ""} bytes=${final.bytes}${final.bytes > size.target ? " (over target)" : ""}${size.sliceLookupTable ? " sliceAlt" : ""} blockhash=${final.blockhash.slice(0, 8)}… lastValidBlockHeight=${final.lastValidBlockHeight} ` +
      `cu=${final.computeUnitLimit}@${final.computeUnitPrice}µL (used ${final.finalUnitsConsumed}) loadedData<=${final.loadedAccountsDataLimit} ` +
      `priorityFee=${final.priorityFeeLamports} lamports solRequirement=${solRequirement.total} lamports`,
  );
  const ref: QuoteReference = {
    v: 1,
    id: refId,
    item: item.id,
    package: packageValue,
    payer: payer.toBase58(),
    mint,
    usdcDueRaw: usdcDueRaw.toString(),
    payRaw: payRaw.toString(),
    testMode,
    env: deploymentEnv(),
    blockhash: final.blockhash,
    lastValidBlockHeight: final.lastValidBlockHeight,
    iat: now,
    exp,
    cb,
  };

  return {
    reference: signReference(ref),
    expiresAt: new Date(ref.exp).toISOString(),
    transaction: Buffer.from(final.transaction.serialize()).toString("base64"),
    blockhash: final.blockhash,
    lastValidBlockHeight: final.lastValidBlockHeight,
    pay: {
      mint,
      symbol: input.symbol,
      decimals: input.decimals,
      uiMultiplier: input.uiMultiplier,
      amount: rawToUi(payRaw, input.uiMultiplier, input.decimals),
      amountRaw: payRaw.toString(),
    },
    usdcDue: { amount: Number(usdcDueRaw) / 1e6, amountRaw: usdcDueRaw.toString() },
    listPrice: { value: packageValue, currency },
    cashback: { base: cb.base, boost: cb.boost, total: Math.round((cb.base + cb.boost) * 10000) / 10000, ...(cb.noBoost ? { noBoost: cb.noBoost } : {}) },
    testMode,
    route,
    size: { ...size, bytes: final.bytes, overTarget: final.bytes > size.target },
    createsSliceUsdcAccount,
    solRequirement,
    priorityFee: {
      microLamportsPerComputeUnit: built.computeUnitPrice,
      computeUnitLimit: built.computeUnitLimit,
      lamports: built.priorityFeeLamports,
    },
    simulation: { unitsConsumed: built.unitsConsumed },
  };
}

const fmtUi = (input: InputToken, raw: bigint) =>
  rawToUi(raw, input.uiMultiplier, input.decimals).toLocaleString("en-US", { maximumFractionDigits: 9 });

/** The payer holds at least the amount it pays (SOL fees are checked once the transaction exists). */
async function assertTokenBalance(payer: PublicKey, input: InputToken, needRaw: bigint) {
  const have = await payerBalanceRaw(payer, input);
  if (have < needRaw) {
    throw new PaymentError(
      "insufficient_balance",
      `Not enough ${input.symbol}: this payment needs ${fmtUi(input, needRaw)}, your wallet has ${fmtUi(input, have)}.`,
    );
  }
}

/** SOL balance >= amount + requirement when paying with SOL, else >= requirement. */
async function assertSolRequirement(payer: PublicKey, input: InputToken, payRaw: bigint, requirement: Requirement) {
  const solLamports = BigInt(await rpc().getBalance(payer, "confirmed"));
  const result = affordability({
    payWithSol: input.isSol,
    balanceRaw: input.isSol ? solLamports : payRaw,
    amountRaw: payRaw,
    solLamports,
    requirementLamports: requirement.total,
  });
  if (result.ok) return;
  const sol = (lamports: number | bigint) => lamportsToSol(lamports).toLocaleString("en-US", { maximumFractionDigits: 9 });
  throw new PaymentError(
    "insufficient_balance",
    input.isSol
      ? `Not enough SOL: this payment needs ${sol(payRaw)} SOL plus ${sol(requirement.total)} SOL for network fees and account rent, your wallet has ${sol(solLamports)} SOL.`
      : `Not enough SOL for network fees: this payment needs ${sol(requirement.total)} SOL, your wallet has ${sol(solLamports)} SOL.`,
  );
}

async function simulateOrExplain<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof SimulationError) {
      console.error(`[pay] simulation failed (${e.code}):`, e.logs.slice(-6).join(" | "));
      throw new PaymentError(e.code, e.message);
    }
    throw e;
  }
}

export function toPaymentError(e: unknown): PaymentError | null {
  if (e instanceof PaymentError) return e;
  if (e instanceof JupiterError) {
    return e.code === "no_route"
      ? new PaymentError("no_route", "No route for this token")
      : new PaymentError("jupiter_unavailable", "The swap service is unavailable right now. Try again shortly.", 502);
  }
  return null;
}

// ---------- verify ----------

const fail = (signature: string, reason: VerifyReason, message: string): VerifyResponse => ({
  paid: false,
  signature,
  reason,
  message,
});

export class InvalidReferenceError extends Error {}

/**
 * Checks a payment against its signed reference by reading the chain. The quote's 60 second
 * expiry is not applied here: a transaction that landed and paid in full is paid.
 */
export async function verifyPayment(
  signature: string,
  referenceToken: string,
  commitment: "confirmed" | "finalized" = "confirmed",
): Promise<VerifyResponse> {
  const ref = readReference(referenceToken);
  if (!ref) throw new InvalidReferenceError("The payment reference is invalid.");
  // A test-mode quote (TEST_PRICE_USD) must never count as a real payment, and quotes from another
  // deployment (for example a preview sharing the signing secret) are not accepted here.
  if (ref.env !== deploymentEnv() || ref.testMode !== isTestMode()) {
    return fail(signature, "wrong_mode", "This payment quote was issued in a different mode or environment.");
  }
  const refFacts = {
    id: ref.id,
    payer: ref.payer,
    usdcDueRaw: ref.usdcDueRaw,
    testMode: ref.testMode,
    lastValidBlockHeight: ref.lastValidBlockHeight,
  };

  // Read the block height BEFORE looking the signature up, so "never landed" is only concluded
  // when the blockhash had already expired at the time of the lookup.
  const blockHeightBeforeLookup = await rpc().getBlockHeight(commitment);
  let tx;
  try {
    tx = await rpc().getParsedTransaction(signature, { commitment, maxSupportedTransactionVersion: 0 });
  } catch (e) {
    // Slice only ever builds v0 transactions, so a newer version cannot be one of its payments.
    if (/Transaction version \(\d+\) is not supported/i.test(e instanceof Error ? e.message : String(e))) {
      return fail(signature, "reference_mismatch", "This transaction does not belong to this payment quote.");
    }
    throw e;
  }

  if (!tx) {
    const { value } = await rpc().getSignatureStatuses([signature], { searchTransactionHistory: true });
    const verdict = paymentVerdict(signature, refFacts, { landed: false, blockHeightBeforeLookup, statusFound: value[0] != null });
    console.log(
      `[pay/verify] ref=${ref.id} sig=${signature.slice(0, 12)}… not on chain (status ${value[0] ? "known" : "unknown"}, ` +
        `height ${blockHeightBeforeLookup}/${ref.lastValidBlockHeight}) -> ${verdict.paid ? "paid" : verdict.reason}`,
    );
    return verdict;
  }

  const slice = sliceWalletAddress();
  const sum = (balances: TokenBalance[] | null | undefined) =>
    (balances ?? [])
      .filter((b) => b.mint === USDC_MINT && b.owner === slice)
      .reduce((total, b) => total + BigInt(b.uiTokenAmount.amount), 0n);
  const feePayer = tx.transaction.message.accountKeys[0];
  const sliceMemos = tx.transaction.message.instructions
    .filter((ix) => ix.programId.equals(MEMO_PROGRAM_ID) && "parsed" in ix && typeof ix.parsed === "string")
    .map((ix) => ("parsed" in ix ? String(ix.parsed) : ""))
    .filter((memo) => memo.startsWith("slice:"));

  const landedVerdict = paymentVerdict(signature, refFacts, {
    landed: true,
    tx: {
      failed: tx.meta?.err != null,
      feePayer: feePayer?.pubkey.toBase58() ?? "",
      feePayerSigned: Boolean(feePayer?.signer),
      sliceMemos,
      sliceUsdcBefore: sum(tx.meta?.preTokenBalances),
      sliceUsdcAfter: sum(tx.meta?.postTokenBalances),
    },
  });
  console.log(
    `[pay/verify] ref=${ref.id} sig=${signature.slice(0, 12)}… landed in slot ${tx.slot} -> ` +
      (landedVerdict.paid ? `paid ${landedVerdict.usdcReceivedRaw} raw USDC` : landedVerdict.reason),
  );
  return landedVerdict;
}

// ---------- send ----------

export type SendResult = {
  signature: string;
  /** "expired": the blockhash's last valid height has passed; the transaction can no longer land. */
  status: "pending" | "confirmed" | "finalized" | "failed" | "expired";
  blockHeight: number;
  lastValidBlockHeight: number;
};

export class SendError extends Error {
  constructor(
    readonly code: "invalid_transaction" | "transaction_mismatch" | "quote_expired" | "stale_blockhash" | "send_rejected",
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "SendError";
  }
}

/**
 * A first send needs at least this many blocks of blockhash validity left to have a fair chance
 * to land. Blocks come about every 220 ms, so a blockhash lives about 32 seconds: 45 blocks is
 * about 10 seconds. With less, the client prepares a fresh transaction instead.
 */
const MIN_BLOCKS_LEFT_FOR_FIRST_SEND = 45;

const rpcHost = () => {
  try {
    return new URL(rpc().rpcEndpoint).host; // host only: the URL's query can hold an API key
  } catch {
    return "?";
  }
};

/**
 * Broadcasts a transaction the payer's wallet signed, through the configured RPC. The first send
 * runs preflight and is refused once the quote has expired (60 seconds): that window limits when
 * a payment may be sent. Rebroadcasts of the same transaction skip preflight and are allowed until
 * its blockhash expires. Never signs anything.
 */
export async function sendPayment(signedBase64: string, referenceToken: string, rebroadcast: boolean): Promise<SendResult> {
  const ref = readReference(referenceToken);
  if (!ref) throw new InvalidReferenceError("The payment reference is invalid.");

  let bytes: Buffer;
  let tx: VersionedTransaction;
  try {
    bytes = Buffer.from(signedBase64, "base64");
    tx = VersionedTransaction.deserialize(bytes);
  } catch {
    throw new SendError("invalid_transaction", "The signed transaction could not be read.", 400);
  }
  // It must be the transaction prepared for this reference: same payer, blockhash and memo.
  const keys = tx.message.staticAccountKeys;
  const memo = memoFor(ref.id);
  const hasMemo = tx.message.compiledInstructions.some(
    (ix) => keys[ix.programIdIndex]?.equals(MEMO_PROGRAM_ID) && Buffer.from(ix.data).toString("utf8") === memo,
  );
  if (keys[0]?.toBase58() !== ref.payer || tx.message.recentBlockhash !== ref.blockhash || !hasMemo) {
    throw new SendError("transaction_mismatch", "This transaction does not match the payment quote.", 400);
  }
  const payerSignature = tx.signatures[0];
  if (!payerSignature || payerSignature.every((b) => b === 0)) {
    throw new SendError("invalid_transaction", "The transaction is not signed.", 400);
  }
  const signature = base58Encode(payerSignature);
  const tag = `[pay/send] ref=${ref.id} sig=${signature.slice(0, 12)}… ${rebroadcast ? "rebroadcast" : "first send"}`;

  if (!rebroadcast && Date.now() > ref.exp) {
    console.log(`${tag}: refused, quote expired ${Math.round((Date.now() - ref.exp) / 1000)}s ago`);
    throw new SendError("quote_expired", "The price expired before the payment was sent. Nothing was sent.", 410);
  }

  const blockHeight = await rpc().getBlockHeight("confirmed");
  if (!rebroadcast && ref.lastValidBlockHeight - blockHeight < MIN_BLOCKS_LEFT_FOR_FIRST_SEND) {
    console.log(`${tag}: not sent, only ${ref.lastValidBlockHeight - blockHeight} blocks of validity left`);
    throw new SendError("stale_blockhash", "The approval took too long for this transaction to land. Nothing was sent.", 409);
  }
  if (blockHeight > ref.lastValidBlockHeight) {
    console.log(`${tag}: not sent, blockhash expired (height ${blockHeight} > last valid ${ref.lastValidBlockHeight})`);
    return { signature, status: "expired", blockHeight, lastValidBlockHeight: ref.lastValidBlockHeight };
  }

  try {
    await rpc().sendRawTransaction(bytes, { skipPreflight: rebroadcast, preflightCommitment: "confirmed", maxRetries: 0 });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.log(`${tag}: RPC ${rpcHost()} refused: ${message.slice(0, 300)}`);
    if (!rebroadcast) {
      throw new SendError("send_rejected", `The network refused the payment, so nothing was sent: ${message.slice(0, 200)}`, 422);
    }
  }

  const { value } = await rpc().getSignatureStatuses([signature]);
  const s = value[0];
  const status: SendResult["status"] = !s
    ? "pending"
    : s.err
      ? "failed"
      : s.confirmationStatus === "finalized"
        ? "finalized"
        : s.confirmationStatus === "confirmed"
          ? "confirmed"
          : "pending";
  console.log(`${tag}: sent via ${rpcHost()}, height ${blockHeight}/${ref.lastValidBlockHeight}, status ${status}`);
  return { signature, status, blockHeight, lastValidBlockHeight: ref.lastValidBlockHeight };
}
