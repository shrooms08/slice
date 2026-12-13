// The order state machine. Portable: run by the server (after fulfil, and resumed when an order
// page is opened) and by scripts/cashback-retry.mjs. Safe to re-run and to run concurrently:
// - one worker per order (a lock with a token; only the holder can write, extend or release it);
// - the lock is extended right before each irreversible step and the run stops if it was lost;
// - each broadcast needs a one-shot send claim, so a transaction is never sent by two workers;
// - each step records what it did before moving on.
import { randomBytes } from "node:crypto";
import {
  type BitrefillClient,
  BitrefillError,
  type BitrefillInvoice,
  cheapestPackage,
  INVOICE_FAILED,
  ORDER_FAILED,
  packageForValue,
  redemption,
} from "./bitrefill.ts";
import type { CashbackOutcome } from "./cashback.ts";
import { encryptCode } from "./crypto.ts";
import { type Lock, LockLostError, type OrderStore } from "./store.ts";
import type { Order } from "./types.ts";

export const TEST_PRODUCT_ID = "test-gift-card-code";
/** Lock lifetime. Each run is bounded well below it, and it is extended before irreversible steps. */
export const LOCK_SECONDS = 240;
/** A send claim outlives any blockhash, so a duplicate can never be broadcast. */
const SEND_CLAIM_SECONDS = 15 * 60;

export type BroadcastGuard = (signature: string, purpose: string) => Promise<boolean>;

export type ProcessDeps = {
  store: OrderStore;
  bitrefill: BitrefillClient;
  sendCashback: (
    order: Order,
    persist: (cashback: Order["cashback"]) => Promise<void>,
    /** Extends the lock and takes the one-shot send claim for this cashback attempt. */
    beforeBroadcast: (signature: string, attempt: number) => Promise<boolean>,
  ) => Promise<CashbackOutcome>;
  /** Real purchases only: pays a usdc_solana invoice from the Slice wallet, returns the signature. */
  payInvoice: (
    invoice: BitrefillInvoice,
    order: Order,
    persist: (signature: string, lastValidBlockHeight: number) => Promise<void>,
    beforeBroadcast: BroadcastGuard,
  ) => Promise<string>;
  /** State of a previously broadcast signature (real purchases). */
  signatureState?: (signature: string, lastValidBlockHeight: number) => Promise<"confirmed" | "failed" | "pending" | "expired">;
  encryptionKey: string;
  /** Safety switch: real (non-test) purchases also need ALLOW_REAL_PURCHASES=true. */
  allowRealPurchases: boolean;
  pollIntervalMs?: number;
  /** How long one run waits for delivery before leaving the order to be resumed. */
  pollTimeoutMs?: number;
  /** Test mode: after this long without delivery, the order is refunded. */
  cardGiveUpMs?: number;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
  /**
   * Launch boost bookkeeping (optional: without it, nothing is tracked). The order's boost is
   * confirmed as reserved while it is open, paid once cashback is sent, released on refund. Each
   * call is idempotent; a failure is logged and never stops the order.
   */
  boost?: BoostHooks;
};

export type BoostHooks = {
  confirm(order: Order): Promise<void>;
  settle(order: Order, outcome: "paid" | "released"): Promise<void>;
};

/** Order ids start with a letter so they can never be read back as a JSON number. */
export function newOrderId(): string {
  return "o" + randomBytes(12).toString("base64url");
}

/**
 * Creates the order for a verified payment, claiming the payment signature and writing the order
 * in one atomic step. The same payment always maps to the same single order.
 */
export async function claimOrder(
  store: OrderStore,
  draft: Omit<Order, "id" | "status" | "createdAt" | "updatedAt">,
): Promise<{ orderId: string; created: boolean }> {
  const now = new Date().toISOString();
  const order: Order = { ...draft, id: newOrderId(), status: "paid", createdAt: now, updatedAt: now };
  const claim = await store.claimAndCreate(draft.signature, order);
  return { orderId: claim.orderId, created: claim.claimed };
}

/** Moves an order forward as far as it can go now. Returns the latest order. */
export async function processOrder(orderId: string, deps: ProcessDeps, opts: { retryCashback?: boolean } = {}): Promise<Order | null> {
  const { store } = deps;
  const log = deps.log ?? (() => {});
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const lock = await store.lock(orderId, LOCK_SECONDS);
  if (!lock) return store.get(orderId); // another worker holds it

  let order = await store.get(orderId);
  try {
    if (!order) return null;
    const save = async (next: Order) => {
      order = await store.save(next, order!.status, lock);
      return order;
    };
    const refund = (reason: string) => {
      log(`order ${orderId}: refund due (${reason})`);
      return save({ ...order!, status: "refund_due", refund: { reason, at: new Date().toISOString() } });
    };
    /** Extends the lock and takes the one-shot claim for a broadcast. */
    const guard: BroadcastGuard = async (signature, purpose) => {
      await store.extend(lock, LOCK_SECONDS);
      return store.claimSend(orderId, purpose, signature, SEND_CLAIM_SECONDS);
    };
    let retryCashback = opts.retryCashback ?? false;
    const boost = async (step: () => Promise<void> | undefined) => {
      try {
        await step();
      } catch (e) {
        log(`order ${orderId}: boost ledger not updated (${e instanceof Error ? e.message : e}); will retry on the next run`);
      }
    };
    // An open order owes its boost: make sure it is reserved (covers a crash right after creation).
    if (order.status !== "cashback_sent" && order.status !== "refund_due") await boost(() => deps.boost?.confirm(order!));

    for (let step = 0; step < 10; step++) {
      const current: Order = order!;
      switch (current.status) {
        case "paid":
          await buyCard(current, deps, lock, save, refund, guard, log);
          break;

        case "card_ordered": {
          const settled = await waitForCard(current, deps, save, refund, sleep, log);
          if (!settled) return order;
          break;
        }

        case "card_delivered":
          await runCashback(current, deps, save, guard);
          break;

        case "cashback_pending":
          if (!retryCashback) return order;
          retryCashback = false;
          await runCashback(current, deps, save, guard);
          break;

        default:
          // cashback_sent and refund_due are final: the boost is paid, or released back to the pool.
          await boost(() => deps.boost?.settle(current, current.status === "cashback_sent" ? "paid" : "released"));
          return order;
      }
    }
    return order;
  } catch (e) {
    if (e instanceof LockLostError) {
      log(e.message);
      return store.get(orderId);
    }
    throw e;
  } finally {
    await store.release(lock);
  }
}

async function buyCard(
  current: Order,
  deps: ProcessDeps,
  lock: Lock,
  save: (o: Order) => Promise<Order>,
  refund: (reason: string) => Promise<Order>,
  guard: BroadcastGuard,
  log: (line: string) => void,
) {
  if (current.card.invoiceId) {
    await save({ ...current, status: "card_ordered" });
    return;
  }
  if (current.card.purchaseStartedAt) {
    // A previous run started buying but stopped before recording the invoice. Buying again could
    // buy two cards, so refund instead (Bitrefill has no idempotency key).
    await refund("The card purchase was interrupted. Support will check it.");
    return;
  }
  if (!current.testMode && !deps.allowRealPurchases) {
    await refund("Real gift card purchases are not enabled yet.");
    return;
  }
  const productId = current.testMode ? TEST_PRODUCT_ID : current.card.productId;
  let order = await save({ ...current, card: { ...current.card, productId, purchaseStartedAt: new Date().toISOString() } });

  let invoice: BitrefillInvoice;
  try {
    const product = await deps.bitrefill.getProduct(productId);
    const packageId = current.testMode ? cheapestPackage(product) : packageForValue(product, current.package.value);
    if (!packageId) {
      await refund(`The ${current.package.value} ${current.package.currency} card is not available right now.`);
      return;
    }
    await deps.store.extend(lock, LOCK_SECONDS); // irreversible: creating (and in test mode paying) an invoice
    invoice = await deps.bitrefill.createInvoice({
      products: [{ product_id: productId, package_id: packageId, quantity: 1 }],
      payment_method: current.testMode ? "balance" : "usdc_solana",
      ...(current.testMode ? { auto_pay: true } : {}),
    });
    order = await save({
      ...order,
      status: "card_ordered",
      card: { ...order.card, packageId, invoiceId: invoice.id, bitrefillOrderId: invoice.orders?.[0]?.id, invoiceStatus: invoice.status },
    });
    log(`order ${order.id}: Bitrefill invoice ${invoice.id} created (${invoice.status})`);
  } catch (e) {
    if (e instanceof LockLostError) throw e;
    log(`order ${current.id}: card purchase failed: ${e instanceof BitrefillError || e instanceof Error ? e.message : String(e)}`);
    await refund("We could not buy your card.");
    return;
  }

  if (!current.testMode) {
    try {
      const sig = await deps.payInvoice(
        invoice,
        order,
        async (signature, lastValidBlockHeight) => {
          order = await save({ ...order, card: { ...order.card, invoicePaymentSignature: signature, invoicePaymentLastValidBlockHeight: lastValidBlockHeight } });
        },
        guard,
      );
      log(`order ${order.id}: invoice paid ${sig.slice(0, 12)}…`);
    } catch (e) {
      if (e instanceof LockLostError) throw e;
      if (order.card.invoicePaymentSignature) {
        // Broadcast (or about to be): never refund now. waitForCard checks the payment's outcome.
        log(`order ${order.id}: invoice payment outcome pending: ${e instanceof Error ? e.message : e}`);
      } else {
        log(`order ${order.id}: invoice payment not sent: ${e instanceof Error ? e.message : e}`);
        await refund("We could not pay for your card.");
      }
    }
  }
}

async function waitForCard(
  order: Order,
  deps: ProcessDeps,
  save: (o: Order) => Promise<Order>,
  refund: (reason: string) => Promise<Order>,
  sleep: (ms: number) => Promise<void>,
  log: (line: string) => void,
): Promise<boolean> {
  const interval = deps.pollIntervalMs ?? 2_000;
  const deadline = Date.now() + (deps.pollTimeoutMs ?? 40_000);
  let current = order;
  for (;;) {
    try {
      let bitrefillOrderId = current.card.bitrefillOrderId;
      if (current.card.invoiceId) {
        const invoice = await deps.bitrefill.getInvoice(current.card.invoiceId);
        if (INVOICE_FAILED.has(invoice.status) && (await nothingPaid(current, deps))) {
          await refund("The card provider could not complete the purchase.");
          return true;
        }
        bitrefillOrderId = bitrefillOrderId ?? invoice.orders?.[0]?.id;
        if (invoice.status !== current.card.invoiceStatus || bitrefillOrderId !== current.card.bitrefillOrderId) {
          current = await save({ ...current, card: { ...current.card, invoiceStatus: invoice.status, bitrefillOrderId } });
        }
        // Real mode: a payment that definitely did not land, on an invoice still unpaid.
        if (!current.testMode && invoice.status === "unpaid" && current.card.invoicePaymentSignature && (await nothingPaid(current, deps))) {
          await refund("We could not pay for your card.");
          return true;
        }
      }
      if (bitrefillOrderId) {
        const bo = await deps.bitrefill.getOrder(bitrefillOrderId);
        if (bo.status === "delivered") {
          await save({
            ...current,
            status: "card_delivered",
            card: {
              ...current.card,
              orderStatus: bo.status,
              redemptionEncrypted: encryptCode(JSON.stringify(redemption(bo)), deps.encryptionKey, current.id),
              deliveredAt: new Date().toISOString(),
            },
          });
          log(`order ${current.id}: card delivered`);
          return true;
        }
        if (ORDER_FAILED.has(bo.status)) {
          await refund("The card provider could not deliver your card.");
          return true;
        }
        if (bo.status !== current.card.orderStatus) current = await save({ ...current, card: { ...current.card, orderStatus: bo.status } });
      }
    } catch (e) {
      if (e instanceof LockLostError) throw e;
      log(`order ${current.id}: delivery check failed: ${e instanceof Error ? e.message : e}`);
    }
    if (Date.now() >= deadline) {
      const started = Date.parse(current.card.purchaseStartedAt ?? current.createdAt);
      if (Date.now() - started > (deps.cardGiveUpMs ?? 30 * 60_000)) {
        if (current.testMode) {
          await refund("Your card was not delivered in time.");
          return true;
        }
        // Real mode: the card may be paid for and still arrive. Flag it for support, never refund blindly.
        if (!current.card.needsSupport) {
          current = await save({ ...current, card: { ...current.card, needsSupport: "Not delivered within 30 minutes." } });
          log(`order ${current.id}: needs support (not delivered within 30 minutes)`);
        }
      }
      return false; // try again later
    }
    await sleep(interval);
  }
}

/** Real mode: true only when the invoice payment definitely did not move funds. */
async function nothingPaid(order: Order, deps: ProcessDeps): Promise<boolean> {
  const sig = order.card.invoicePaymentSignature;
  if (!sig || order.testMode) return true;
  if (!deps.signatureState || order.card.invoicePaymentLastValidBlockHeight == null) return false;
  const state = await deps.signatureState(sig, order.card.invoicePaymentLastValidBlockHeight);
  return state === "expired" || state === "failed";
}

async function runCashback(order: Order, deps: ProcessDeps, save: (o: Order) => Promise<Order>, guard: BroadcastGuard) {
  let current = order;
  const persist = async (cashback: Order["cashback"]) => {
    current = await save({ ...current, cashback });
  };
  let outcome: CashbackOutcome;
  try {
    outcome = await deps.sendCashback(current, persist, (signature, attempt) => guard(signature, `cashback-${attempt}`));
  } catch (e) {
    if (e instanceof LockLostError) throw e;
    outcome = {
      status: "pending",
      cashback: {
        ...current.cashback,
        attempts: (current.cashback.attempts ?? 0) + 1,
        pendingReason: `Cashback could not be prepared: ${e instanceof Error ? e.message.slice(0, 120) : String(e)}`,
      },
    };
  }
  await save({ ...current, status: outcome.status === "sent" ? "cashback_sent" : "cashback_pending", cashback: outcome.cashback });
}
