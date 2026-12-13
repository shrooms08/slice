// One full simulated order through each cashback path: quote (rate decided, boost held), order
// created (claim), card bought (fake Bitrefill), cashback sent or pending (fake treasury), and the
// boost pool settled. Real code throughout except Bitrefill and the chain: the same ledger, quote
// decision, order state machine, rate lock and cashback amount math the app runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { BitrefillClient } from "./bitrefill.ts";
import { BoostLedger, boostHooks, quoteCashback, type BoostConfig } from "./boost.ts";
import { cashbackBlocker, cashbackRaw } from "./cashback-math.ts";
import { claimOrder, processOrder, type ProcessDeps } from "./process.ts";
import { orderRate, rateFromQuote } from "./rate.ts";
import { MemoryRedis, OrderStore } from "./store.ts";
import type { Order } from "./types.ts";

const WALLET = "GfR6TUrxYexzVv6rtyMTt9kRCuEkTViBAJNcLXFMYvKK";
const TEST_CHARGE_USD = 0.02; // TEST MODE charges $0.02 for any card
const STOCK_USD = 100; // price of one UI unit of the stock token in this simulation

const fakeBitrefill = (fail = false): BitrefillClient =>
  ({
    getProduct: async () => ({ id: "test-gift-card-code", packages: [{ id: "test-gift-card-code<&>10", value: "10" }] }),
    createInvoice: async () => {
      if (fail) throw new Error("Bitrefill: product out of stock");
      return { id: "inv-1", status: "all_delivered", orders: [{ id: "ord-1", status: "delivered" }] };
    },
    getInvoice: async () => ({ id: "inv-1", status: "all_delivered", orders: [{ id: "ord-1", status: "delivered" }] }),
    getOrder: async () => ({ id: "ord-1", status: "delivered", redemption_info: { code: "TEST-CODE", instructions: "Redeem" } }),
  }) as unknown as BitrefillClient;

type World = { store: OrderStore; ledger: BoostLedger; treasuryRaw: bigint; sent: Order[] };

function world(cfg: BoostConfig): World {
  const redis = new MemoryRedis();
  return { store: new OrderStore(redis), ledger: new BoostLedger(redis, cfg), treasuryRaw: 10n ** 12n, sent: [] };
}

/** The deps the server builds, with the chain replaced: the amount uses the order's locked rate
 *  exactly like sendCashback (orderRate + cashbackRaw), fixed at the first attempt. */
function deps(w: World, opts: { cardFails?: boolean } = {}): ProcessDeps {
  return {
    store: w.store,
    bitrefill: fakeBitrefill(opts.cardFails),
    sendCashback: async (order, persist, beforeBroadcast) => {
      let cb = { ...order.cashback, attempts: (order.cashback.attempts ?? 0) + 1 };
      if (!cb.amountRaw) {
        const a = cashbackRaw({ usdCharged: order.payment.usdCharged, stockUsdPerUi: STOCK_USD, uiMultiplier: 1, decimals: 9, rate: orderRate(order) });
        cb = { ...cb, usdValue: a.usdValue, amountRaw: a.amountRaw.toString(), amountUi: a.amountUi, listPriceUsdValue: order.payment.listPriceUsd * orderRate(order) };
      }
      const blocker = cashbackBlocker({ stockBalanceRaw: w.treasuryRaw, amountRaw: BigInt(cb.amountRaw!), solLamports: 1e9, requirementLamports: 1, transferHookProgram: null, paused: false });
      if (blocker) return { status: "pending", cashback: { ...cb, pendingReason: blocker } };
      await persist(cb);
      if (!(await beforeBroadcast(`cb-${order.id}`, cb.attempts))) return { status: "pending", cashback: { ...cb, pendingReason: "in progress" } };
      w.treasuryRaw -= BigInt(cb.amountRaw!);
      const sent = { ...cb, signature: `cb-${order.id}`, sentAt: new Date().toISOString(), pendingReason: undefined };
      w.sent.push({ ...order, cashback: sent });
      return { status: "sent", cashback: sent };
    },
    payInvoice: async () => {
      throw new Error("never in test mode");
    },
    encryptionKey: randomBytes(32).toString("base64"),
    allowRealPurchases: false,
    pollIntervalMs: 1,
    pollTimeoutMs: 50,
    sleep: async () => {},
    boost: boostHooks(w.ledger),
  };
}

/** Quote (as /api/pay/prepare) then order (as /api/order/fulfil) for one payment. */
async function buy(w: World, itemId: string, opts: { signature?: string; legacyQuote?: boolean } = {}) {
  const refId = randomBytes(9).toString("base64url");
  const now = Date.now();
  const cb = opts.legacyQuote ? undefined : await quoteCashback(w.ledger, { itemId, refId, payer: WALLET, usdDue: TEST_CHARGE_USD, exp: now + 60_000 }, now);
  const { orderId } = await claimOrder(w.store, {
    signature: opts.signature ?? `sig-${refId}`,
    testMode: true,
    item: { id: itemId, name: itemId, cardLabel: "card", company: "Co" },
    package: { value: 50, currency: "USD" },
    payer: WALLET,
    payment: { mint: "So11111111111111111111111111111111111111112", amountRaw: "1", usdcDueRaw: "20000", usdcReceivedRaw: "20000", usdCharged: TEST_CHARGE_USD, listPriceUsd: 50 },
    card: { productId: "x" },
    cashback: { mint: "m", attempts: 0, ...(opts.legacyQuote ? {} : { rate: rateFromQuote(cb, refId, now) }) },
  });
  return { orderId, cb };
}

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-12, `${a} != ${b}`);

test("path: boosted order (5% tier) pays 5% of the $0.02 test charge and marks the boost paid", async () => {
  const w = world({ budgetUsd: 0.25, capUsdPerWallet: 5 });
  const { orderId, cb } = await buy(w, "gta-6");
  assert.deepEqual(cb, { base: 0.01, boost: 0.04, boostUsd: 0.0008 });
  near((await w.ledger.status()).reservedUsd, 0.0008); // held at quote time
  const done = await processOrder(orderId, deps(w));
  assert.equal(done?.status, "cashback_sent");
  near(done!.cashback.usdValue!, 0.001); // 5% of $0.02
  assert.equal(done!.cashback.rate?.total, 0.05);
  const s = await w.ledger.status();
  near(s.paidUsd, 0.0008);
  near(s.reservedUsd, 0);
});

test("path: base rate only when the pool cannot cover the whole boost", async () => {
  const w = world({ budgetUsd: 0.0005, capUsdPerWallet: 5 }); // less than one 4% boost of $0.02
  const { orderId, cb } = await buy(w, "lululemon");
  assert.deepEqual(cb, { base: 0.01, boost: 0, boostUsd: 0, noBoost: "pool" });
  const done = await processOrder(orderId, deps(w));
  assert.equal(done?.status, "cashback_sent");
  near(done!.cashback.usdValue!, 0.0002); // 1% of $0.02
  const s = await w.ledger.status();
  near(s.paidUsd, 0);
  near(s.reservedUsd, 0);
});

test("path: base rate only when the wallet is at its monthly cap", async () => {
  const w = world({ budgetUsd: 10, capUsdPerWallet: 0.001 });
  const first = await buy(w, "nike"); // 2% boost of $0.02 = $0.0004: fits
  assert.equal(first.cb!.boost, 0.02);
  await processOrder(first.orderId, deps(w));
  const second = await buy(w, "nike"); // $0.0004 + $0.0004 = $0.0008: fits
  assert.equal(second.cb!.boost, 0.02);
  const third = await buy(w, "nike"); // $0.0012 > $0.001: over the cap
  assert.deepEqual(third.cb, { base: 0.01, boost: 0, boostUsd: 0, noBoost: "cap" });
  const done = await processOrder(third.orderId, deps(w));
  near(done!.cashback.usdValue!, 0.0002);
});

test("path: card purchase fails -> refund_due and the held boost goes back to the pool", async () => {
  const w = world({ budgetUsd: 0.25, capUsdPerWallet: 5 });
  const { orderId } = await buy(w, "roblox");
  near((await w.ledger.status()).reservedUsd, 0.0004);
  const done = await processOrder(orderId, deps(w, { cardFails: true }));
  assert.equal(done?.status, "refund_due");
  const s = await w.ledger.status();
  near(s.reservedUsd, 0);
  near(s.paidUsd, 0);
  assert.equal(s.percentLeft, 100);
});

test("path: treasury cannot cover -> cashback_pending; cashback:retry later sends it at the same locked rate", async () => {
  const w = world({ budgetUsd: 0.25, capUsdPerWallet: 5 });
  w.treasuryRaw = 0n;
  const { orderId } = await buy(w, "amc-theatres");
  const pending = await processOrder(orderId, deps(w));
  assert.equal(pending?.status, "cashback_pending");
  assert.match(pending!.cashback.pendingReason ?? "", /does not hold enough/);
  near((await w.ledger.status()).reservedUsd, 0.0008); // still owed: stays reserved
  const amountBefore = pending!.cashback.amountRaw;
  assert.deepEqual(await w.store.idsWithStatus("cashback_pending"), [orderId]);

  w.treasuryRaw = 10n ** 12n; // treasury funded; then npm run cashback:retry
  const sent = await processOrder(orderId, deps(w), { retryCashback: true });
  assert.equal(sent?.status, "cashback_sent");
  assert.equal(sent!.cashback.amountRaw, amountBefore, "same amount as when first computed");
  assert.equal(sent!.cashback.rate?.total, 0.05, "same locked rate");
  const s = await w.ledger.status();
  near(s.paidUsd, 0.0008);
  near(s.reservedUsd, 0);
});

test("path: a retried order (same payment fulfilled twice, processed twice) counts its boost once", async () => {
  const w = world({ budgetUsd: 0.25, capUsdPerWallet: 5 });
  const a = await buy(w, "southwest", { signature: "same-payment" });
  const b = await buy(w, "southwest", { signature: "same-payment" }); // the client retries fulfil
  assert.equal(a.orderId, b.orderId, "one order per payment");
  await processOrder(a.orderId, deps(w));
  await processOrder(a.orderId, deps(w));
  await processOrder(a.orderId, deps(w), { retryCashback: true });
  assert.equal(w.sent.length, 1, "cashback sent once");
  const s = await w.ledger.status();
  near(s.paidUsd, 0.0004);
  // The second quote's hold (b) never became an order: it lapses with its quote.
  near(s.reservedUsd, 0.0004);
  near((await w.ledger.status(Date.now() + 60_000 + 16 * 60_000)).reservedUsd, 0);
});

test("path: an order made before per-brand rates (no stored rate) still earns and shows 5%", async () => {
  const w = world({ budgetUsd: 0.25, capUsdPerWallet: 5 });
  const { orderId } = await buy(w, "apple", { legacyQuote: true });
  const order = (await w.store.get(orderId))!;
  assert.equal(order.cashback.rate, undefined);
  const done = await processOrder(orderId, deps(w));
  assert.equal(done?.status, "cashback_sent");
  near(done!.cashback.usdValue!, 0.001); // 5% of $0.02
  near((await w.ledger.status()).paidUsd, 0); // never touches the pool
});
