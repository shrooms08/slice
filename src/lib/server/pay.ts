// Payment: any token in, USDC out to Slice. Builds unsigned transactions and verifies confirmed
// ones. Never signs or sends: only the payer signs, in their own wallet.
import "server-only";
import {
  type AddressLookupTableAccount,
  ComputeBudgetProgram,
  PublicKey,
  type TokenBalance,
  type TransactionInstruction,
} from "@solana/web3.js";
import type { PrepareResponse, VerifyReason, VerifyResponse } from "@/lib/api-types";
import type { CatalogueItem } from "@/lib/catalogue";
import { QUOTE_TTL_MS, TEST_PRICE_USD, USDC_DECIMALS, USDC_MINT } from "@/lib/payment";
import { rawToUi, uiToRaw, usdToUsdcRaw } from "@/lib/units";
import { shortenAddress } from "@/lib/format";
import { eurPerUsd, getCoinPrices, getOnchainPrices, getTokenInfo, SOL_COIN_ID, WRAPPED_SOL_MINT } from "@/lib/server/coingecko";
import { isTestMode, sliceWalletAddress } from "@/lib/server/env";
import { requirementForTransaction, TRANSFER_CU_PRICE } from "@/lib/server/fee-requirement";
import { affordability, lamportsToSol, type Requirement } from "@/lib/fee-requirement";
import { JupiterError, jupiterBuild, type JupiterBuild } from "@/lib/server/jupiter";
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
  MAX_TX_BYTES,
  MEMO_PROGRAM_ID,
  memoIx,
  SimulationError,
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
const SWAP_MAX_BYTES = [900, 750];
/** Validator clocks drift a little: tolerance on the block time check. */
const BLOCK_TIME_GRACE_S = 15;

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

type InputToken = { mint: string; symbol: string; decimals: number; uiMultiplier: number; usdPerUi: number | null; isSol: boolean };

async function describeInput(mint: string): Promise<InputToken> {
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
async function payerBalanceRaw(payer: PublicKey, input: InputToken): Promise<bigint> {
  if (input.isSol) return BigInt(await rpc().getBalance(payer, "confirmed"));
  const { value } = await rpc().getParsedTokenAccountsByOwner(payer, { mint: new PublicKey(input.mint) }, "confirmed");
  return value.reduce((sum, a) => sum + BigInt(a.account.data.parsed?.info?.tokenAmount?.amount ?? "0"), 0n);
}

/**
 * Finds an ExactIn swap whose guaranteed minimum USDC output covers the amount due without
 * overpaying by more than MAX_OVERPAY. Jupiter's swap fails onchain below that minimum, so the
 * delivered amount can never be short.
 */
async function sizeSwap(
  input: InputToken,
  usdDue: number,
  usdcDueRaw: bigint,
  taker: string,
  destination: string,
  maxBytes: number,
): Promise<JupiterBuild> {
  if (!input.usdPerUi) throw new PaymentError("token_not_priced", "This token has no reliable price, so it cannot be used to pay.");
  let amount = uiToRaw((usdDue / input.usdPerUi) * (1 + SLIPPAGE_BPS / 10_000 + SIZING_MARGIN), input.uiMultiplier, input.decimals);
  if (amount <= 0n) amount = 1n;
  for (let attempt = 1; attempt <= MAX_SIZING_ATTEMPTS; attempt++) {
    const build = await jupiterBuild({
      inputMint: input.mint,
      outputMint: USDC_MINT,
      amount,
      taker,
      slippageBps: SLIPPAGE_BPS,
      destinationTokenAccount: destination,
      maxBytes,
    });
    const minOut = BigInt(build.otherAmountThreshold);
    if (minOut <= 0n) throw new PaymentError("no_route", "No route for this token");
    const ceiling = usdcDueRaw + (usdcDueRaw * BigInt(Math.round(MAX_OVERPAY * 10_000))) / 10_000n;
    if (minOut >= usdcDueRaw && minOut <= ceiling) return build;
    // Rescale the input by the shortfall or surplus, aiming slightly above the amount due.
    const target = usdcDueRaw + usdcDueRaw / 400n; // +0.25%
    amount = (amount * target + minOut - 1n) / minOut;
  }
  throw new PaymentError("price_moved", "The price is moving too fast to quote. Try again.");
}

export type PrepareInput = { item: CatalogueItem; packageValue: number; mint: string; payer: PublicKey };

export async function preparePayment({ item, packageValue, mint, payer }: PrepareInput): Promise<PrepareResponse> {
  const testMode = isTestMode();
  const coins = await getCoinPrices();
  const { currency } = item.bitrefill;
  const usdDue = testMode ? TEST_PRICE_USD : currency === "USD" ? packageValue : packageValue / eurPerUsd(coins);
  const usdcDueRaw = usdToUsdcRaw(usdDue);

  const slice = new PublicKey(sliceWalletAddress());
  const usdcMint = new PublicKey(USDC_MINT);
  const sliceUsdc = associatedTokenAddress(slice, usdcMint);
  const createsSliceUsdcAccount = !(await accountExists(sliceUsdc));
  const createAta: TransactionInstruction[] = createsSliceUsdcAccount
    ? [createAtaIdempotentIx(payer, sliceUsdc, slice, usdcMint)]
    : [];

  const refId = newReferenceId();
  const memo = memoIx(memoFor(refId));
  const input = await describeInput(mint);

  let built: BuiltTransaction;
  let alts: AddressLookupTableAccount[] = [];
  let payRaw: bigint;
  let route: PrepareResponse["route"];

  if (mint === USDC_MINT) {
    payRaw = usdcDueRaw;
    await assertTokenBalance(payer, input, payRaw);
    const payerUsdc = associatedTokenAddress(payer, usdcMint);
    built = await simulateOrExplain(() =>
      buildAndSimulate({
        feePayer: payer,
        computeBudget: [ComputeBudgetProgram.setComputeUnitPrice({ microLamports: TRANSFER_CU_PRICE })],
        instructions: [
          ...createAta,
          transferCheckedIx(payerUsdc, usdcMint, sliceUsdc, payer, usdcDueRaw, USDC_DECIMALS),
          memo,
        ],
      }),
    );
    route = { kind: "transfer" };
  } else {
    let attempt: { built: BuiltTransaction; swap: JupiterBuild; alts: AddressLookupTableAccount[] } | null = null;
    // A price move between Jupiter's quote and our simulation fails the swap's slippage check:
    // re-quote once before giving up.
    let priceRetries = 1;
    for (let i = 0; i < SWAP_MAX_BYTES.length; ) {
      const maxBytes = SWAP_MAX_BYTES[i];
      const swap = await sizeSwap(input, usdDue, usdcDueRaw, payer.toBase58(), sliceUsdc.toBase58(), maxBytes);
      await assertTokenBalance(payer, input, BigInt(swap.inAmount));
      const swapAlts = lookupTables(swap.addressesByLookupTableAddress);
      const instructions = [
        ...createAta,
        ...swap.setupInstructions.map(fromJupiter),
        fromJupiter(swap.swapInstruction),
        ...(swap.cleanupInstruction ? [fromJupiter(swap.cleanupInstruction)] : []),
        ...swap.otherInstructions.map(fromJupiter),
        memo,
      ];
      try {
        const b = await simulateOrExplain(() =>
          buildAndSimulate({
            feePayer: payer,
            computeBudget: swap.computeBudgetInstructions.map(fromJupiter),
            instructions,
            alts: swapAlts,
          }),
        );
        if (b.bytes <= MAX_TX_BYTES) {
          attempt = { built: b, swap, alts: swapAlts };
          break;
        }
        i++; // Too large: try a smaller route.
      } catch (e) {
        if (e instanceof PaymentError && e.code === "price_moved" && priceRetries-- > 0) continue;
        // web3.js throws when the compiled transaction is over the size limit: try a smaller route.
        if (!(e instanceof RangeError) && !/too large|overrun|encoding/i.test(String(e))) throw e;
        i++;
      }
    }
    if (!attempt) throw new PaymentError("transaction_too_large", "This token's route is too large for one transaction.");
    built = attempt.built;
    alts = attempt.alts;
    payRaw = BigInt(attempt.swap.inAmount);
    route = {
      kind: "jupiter",
      minUsdcOutRaw: attempt.swap.otherAmountThreshold,
      expectedUsdcOutRaw: attempt.swap.outAmount,
      slippageBps: attempt.swap.slippageBps,
      priceImpactPct: Number(attempt.swap.priceImpactPct) * 100,
      venues: [...new Set(attempt.swap.routePlan.map((r) => r.swapInfo.label).filter((l): l is string => !!l))],
    };
  }

  // SOL needed besides the amount paid, computed from this exact transaction. The simulation
  // above already passed; this adds the payer's rent-exempt minimum and the safety margin.
  const solRequirement = await requirementForTransaction(built.transaction, alts, payer);
  await assertSolRequirement(payer, input, payRaw, solRequirement);

  const now = Date.now();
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
    blockhash: built.blockhash,
    lastValidBlockHeight: built.lastValidBlockHeight,
    iat: now,
    exp: now + QUOTE_TTL_MS,
  };

  return {
    reference: signReference(ref),
    expiresAt: new Date(ref.exp).toISOString(),
    transaction: Buffer.from(built.transaction.serialize()).toString("base64"),
    blockhash: built.blockhash,
    lastValidBlockHeight: built.lastValidBlockHeight,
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
    testMode,
    route,
    createsSliceUsdcAccount,
    solRequirement,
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

async function simulateOrExplain(run: () => Promise<BuiltTransaction>): Promise<BuiltTransaction> {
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

/** Checks a confirmed transaction against a signed reference. Always reads the chain first. */
export async function verifyPayment(signature: string, referenceToken: string): Promise<VerifyResponse> {
  const ref = readReference(referenceToken);
  if (!ref) throw new InvalidReferenceError("The payment reference is invalid.");
  // A test-mode quote (TEST_PRICE_USD) must never count as a real payment, and quotes from another
  // deployment (for example a preview sharing the signing secret) are not accepted here.
  if (ref.env !== deploymentEnv() || ref.testMode !== isTestMode()) {
    return fail(signature, "wrong_mode", "This payment quote was issued in a different mode or environment.");
  }

  let tx;
  try {
    tx = await rpc().getParsedTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  } catch (e) {
    // Slice only ever builds v0 transactions, so a newer version cannot be one of its payments.
    if (/Transaction version \(\d+\) is not supported/i.test(e instanceof Error ? e.message : String(e))) {
      return fail(signature, "reference_mismatch", "This transaction does not belong to this payment quote.");
    }
    throw e;
  }
  if (!tx) return fail(signature, "not_found", "The transaction is not confirmed yet.");
  if (tx.meta?.err) return fail(signature, "transaction_failed", "The transaction failed onchain. Nothing was paid.");

  const keys = tx.transaction.message.accountKeys;
  const feePayer = keys[0];
  if (!feePayer?.signer || feePayer.pubkey.toBase58() !== ref.payer) {
    return fail(signature, "payer_mismatch", "This transaction was not paid by the wallet the quote was for.");
  }

  // Exactly one Slice memo, and it must be this quote's: one transaction cannot pay two quotes.
  const sliceMemos = tx.transaction.message.instructions.filter(
    (ix) =>
      ix.programId.equals(MEMO_PROGRAM_ID) && "parsed" in ix && typeof ix.parsed === "string" && ix.parsed.startsWith("slice:"),
  );
  if (sliceMemos.length !== 1 || !("parsed" in sliceMemos[0]) || sliceMemos[0].parsed !== memoFor(ref.id)) {
    return fail(signature, "reference_mismatch", "This transaction does not belong to this payment quote.");
  }

  // Slice's USDC received = post minus pre balance across Slice-owned USDC accounts.
  const slice = sliceWalletAddress();
  const sum = (balances: TokenBalance[] | null | undefined) =>
    (balances ?? [])
      .filter((b) => b.mint === USDC_MINT && b.owner === slice)
      .reduce((s, b) => s + BigInt(b.uiTokenAmount.amount), 0n);
  const received = sum(tx.meta?.postTokenBalances) - sum(tx.meta?.preTokenBalances);
  const due = BigInt(ref.usdcDueRaw);
  if (received < due) {
    return fail(
      signature,
      "payment_short",
      `Slice received ${(Number(received) / 1e6).toFixed(6)} USDC but ${(Number(due) / 1e6).toFixed(6)} USDC was due.`,
    );
  }

  // On time: the quoted blockhash can only land while valid (about 60 to 90 seconds). If the
  // wallet replaced the blockhash, fall back to the block time.
  const onTime =
    tx.transaction.message.recentBlockhash === ref.blockhash ||
    (tx.blockTime != null && tx.blockTime <= ref.exp / 1000 + BLOCK_TIME_GRACE_S);
  if (!onTime) {
    return fail(
      signature,
      "late_payment",
      "Slice received this payment after its price expired. Do not pay again: contact support with this transaction.",
    );
  }
  return { paid: true, signature, usdcReceivedRaw: received.toString(), usdcDueRaw: due.toString(), testMode: ref.testMode };
}
