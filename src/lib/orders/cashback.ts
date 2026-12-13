// Cashback: the order's locked rate times the USD charged, paid in the item's stock token from the
// Slice wallet.
// Portable: used by the server after a card is delivered and by scripts/cashback-retry.mjs.
import { type Connection, type Keypair, PublicKey } from "@solana/web3.js";
import { findItem } from "../catalogue.ts";
import { cashbackBlocker, cashbackRaw } from "./cashback-math.ts";
import {
  ata,
  buildAndSign,
  createAtaIdempotentIx,
  memoIx,
  orderMemo,
  readMint,
  sendAndConfirm,
  signatureState,
  tokenBalanceRaw,
  transferCheckedIx,
  walletRequirement,
} from "./onchain.ts";
import type { Order } from "./types.ts";
import { orderRate } from "./rate.ts";

export type CashbackDeps = {
  connection: Connection;
  /** The Slice wallet. Its secret only ever signs Slice's own cashback transactions. */
  slice: Keypair;
  /** USD price per UI unit of a stock, by CoinGecko coin id. */
  stockUsdPerUi: (coingeckoId: string) => Promise<number>;
  /**
   * A second, independent price per UI unit (onchain), used only as a sanity check: if the two
   * disagree by more than MAX_PRICE_GAP, cashback waits instead of paying a wrong amount.
   */
  referenceUsdPerUi?: (mint: string, uiMultiplier: number) => Promise<number | null>;
  /** Persists cashback progress (called before broadcasting, so a retry never double-sends). */
  persist: (cashback: Order["cashback"]) => Promise<void>;
  /**
   * Called right before broadcasting with the signed transaction's signature. Must extend the
   * processing lock and take a one-shot send claim; returning false means another worker is
   * sending, and nothing is broadcast.
   */
  beforeBroadcast: (signature: string, attempt: number) => Promise<boolean>;
  log?: (line: string) => void;
};

/** Largest accepted gap between the CoinGecko price and the onchain reference price. */
const MAX_PRICE_GAP = 0.25;

export type CashbackOutcome =
  | { status: "sent"; cashback: Order["cashback"] }
  | { status: "pending"; cashback: Order["cashback"] };

export async function sendCashback(order: Order, deps: CashbackDeps): Promise<CashbackOutcome> {
  const log = deps.log ?? (() => {});
  const item = findItem(order.item.id);
  if (!item) throw new Error(`Unknown item ${order.item.id}`);
  let cb: Order["cashback"] = { ...order.cashback, attempts: (order.cashback.attempts ?? 0) + 1 };
  const pending = (reason: string): CashbackOutcome => ({ status: "pending", cashback: { ...cb, pendingReason: reason } });

  // A previous attempt was broadcast: find out what happened before doing anything else.
  if (cb.signature && cb.lastValidBlockHeight) {
    const state = await signatureState(deps.connection, cb.signature, cb.lastValidBlockHeight);
    if (state === "confirmed") return { status: "sent", cashback: { ...cb, pendingReason: undefined, sentAt: cb.sentAt ?? new Date().toISOString() } };
    if (state === "pending") return pending("The cashback transaction is still confirming.");
    // failed or expired without landing: safe to build a new one.
    log(`previous cashback ${cb.signature.slice(0, 12)}… ${state}; building a new one`);
    cb = { ...cb, signature: undefined, lastValidBlockHeight: undefined };
  }

  const mint = await readMint(deps.connection, new PublicKey(item.stock.solanaMint));
  // Amount: fixed at the first attempt so retries send what the customer was shown.
  if (!cb.amountRaw) {
    const price = await deps.stockUsdPerUi(item.stock.coingeckoId);
    const reference = deps.referenceUsdPerUi ? await deps.referenceUsdPerUi(item.stock.solanaMint, mint.uiMultiplier) : null;
    if (reference && Math.abs(price / reference - 1) > MAX_PRICE_GAP) {
      log(`cashback price check failed: CoinGecko $${price} vs onchain $${reference}`);
      return pending("The stock price could not be confirmed. Cashback will be sent once it is.");
    }
    // The rate locked in the order's quote (5% for orders made before per-brand rates).
    const rate = orderRate(order);
    const amount = cashbackRaw({
      usdCharged: order.payment.usdCharged,
      stockUsdPerUi: price,
      uiMultiplier: mint.uiMultiplier,
      decimals: mint.decimals,
      rate,
    });
    cb = {
      ...cb,
      tokenProgram: mint.tokenProgram.toBase58(),
      decimals: mint.decimals,
      uiMultiplier: mint.uiMultiplier,
      stockPriceUsd: price,
      usdValue: amount.usdValue,
      listPriceUsdValue: order.payment.listPriceUsd * rate,
      amountRaw: amount.amountRaw.toString(),
      amountUi: amount.amountUi,
    };
  }
  const amountRaw = BigInt(cb.amountRaw!);

  const recipient = new PublicKey(order.payer);
  const source = ata(deps.slice.publicKey, mint.mint, mint.tokenProgram);
  const destination = ata(recipient, mint.mint, mint.tokenProgram);
  const [stockBalanceRaw, solLamports, destinationInfo] = await Promise.all([
    tokenBalanceRaw(deps.connection, source),
    deps.connection.getBalance(deps.slice.publicKey, "confirmed"),
    deps.connection.getAccountInfo(destination, "confirmed"),
  ]);
  const requirementLamports = await walletRequirement(deps.connection, destinationInfo ? [] : [mint.tokenAccountSize]);
  const blocker = cashbackBlocker({
    stockBalanceRaw,
    amountRaw,
    solLamports,
    requirementLamports,
    transferHookProgram: mint.transferHookProgram,
    paused: mint.paused,
  });
  if (blocker) {
    log(`cashback for order ${order.id} pending: ${blocker}`);
    return pending(blocker);
  }

  const instructions = [
    // Slice pays the rent if the customer has no account for this stock yet.
    createAtaIdempotentIx(deps.slice.publicKey, destination, recipient, mint.mint, mint.tokenProgram),
    transferCheckedIx(source, mint.mint, destination, deps.slice.publicKey, amountRaw, mint.decimals, mint.tokenProgram),
    memoIx(orderMemo("cashback", order.id)),
  ];
  const signed = await buildAndSign(deps.connection, deps.slice, instructions);
  if ("simulationError" in signed) {
    log(`cashback simulation failed: ${signed.simulationError} ${signed.logs.slice(-3).join(" | ")}`);
    return pending("The cashback transaction failed in simulation. It will be retried.");
  }
  cb = { ...cb, signature: signed.signature, lastValidBlockHeight: signed.lastValidBlockHeight };
  await deps.persist(cb); // before broadcasting: a crash after this point is detected by the signature check above
  if (!(await deps.beforeBroadcast(signed.signature, cb.attempts))) {
    return pending("Cashback is already being sent.");
  }

  const outcome = await sendAndConfirm(deps.connection, signed, (line) => log(`cashback ${order.id}: ${line}`));
  if (outcome.status === "confirmed") {
    return { status: "sent", cashback: { ...cb, pendingReason: undefined, sentAt: new Date().toISOString() } };
  }
  return pending(
    outcome.status === "expired"
      ? "The cashback transaction did not land in time. It will be retried."
      : `The cashback transaction failed${outcome.error ? `: ${outcome.error.slice(0, 120)}` : ""}. It will be retried.`,
  );
}
