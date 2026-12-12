import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { BitrefillError, type BitrefillClient, usdcInvoiceAmount } from "./bitrefill.ts";
import { cashbackBlocker, cashbackRaw } from "./cashback-math.ts";
import { decryptCode, encryptCode } from "./crypto.ts";
import { claimOrder, processOrder, type ProcessDeps } from "./process.ts";
import { checkReveal, revealMessage } from "./reveal.ts";
import { LockLostError, MemoryRedis, OrderStore } from "./store.ts";
import { InvoicePaymentInFlight, payInvoiceUsdc } from "./invoice-payment.ts";
import { toPublicOrder } from "./types.ts";
import type { Order } from "./types.ts";
import { base58Encode } from "../base58.ts";

const KEY = randomBytes(32).toString("base64");
const PAYER = "GfR6TUrxYexzVv6rtyMTt9kRCuEkTViBAJNcLXFMYvKK";

function draft(signature = "sig-" + randomBytes(8).toString("hex")): Omit<Order, "id" | "status" | "createdAt" | "updatedAt"> {
  return {
    signature,
    testMode: true,
    item: { id: "gta-6", name: "GTA 6", cardLabel: "Xbox gift card (US)", company: "Take-Two" },
    package: { value: 80, currency: "USD" },
    payer: PAYER,
    payment: { mint: "So11111111111111111111111111111111111111112", amountRaw: "350000", usdcDueRaw: "20000", usdcReceivedRaw: "20195", usdCharged: 0.02, listPriceUsd: 80 },
    card: { productId: "xbox-live-usa" },
    cashback: { mint: "TTWofwAge91oFhZs7kpQdyrVRkmevgM88xijGvQFbKo", attempts: 0 },
  };
}

function fakeBitrefill(overrides: Partial<BitrefillClient> = {}): BitrefillClient & { invoicesCreated: number } {
  const state = { invoicesCreated: 0 };
  return Object.assign(state, {
    getProduct: async () => ({ id: "test-gift-card-code", packages: [{ id: "test-gift-card-code<&>20", value: "20" }, { id: "test-gift-card-code<&>10", value: "10" }] }),
    createInvoice: async () => {
      state.invoicesCreated++;
      return { id: "inv-1", status: "all_delivered", orders: [{ id: "ord-1", status: "delivered" }] };
    },
    getInvoice: async () => ({ id: "inv-1", status: "all_delivered", orders: [{ id: "ord-1", status: "delivered" }] }),
    getOrder: async () => ({ id: "ord-1", status: "delivered", redemption_info: { code: "TEST-CODE-1234", instructions: "Redeem at example.com" } }),
    ...overrides,
  });
}

function deps(store: OrderStore, over: Partial<ProcessDeps> = {}): ProcessDeps {
  return {
    store,
    bitrefill: fakeBitrefill(),
    sendCashback: async (order, persist, beforeBroadcast) => {
      const cashback = { ...order.cashback, amountRaw: "5", signature: "cb-sig", attempts: (order.cashback.attempts ?? 0) + 1 };
      await persist(cashback);
      if (!(await beforeBroadcast("cb-sig", cashback.attempts))) return { status: "pending", cashback: { ...cashback, pendingReason: "in progress" } };
      return { status: "sent", cashback };
    },
    payInvoice: async () => {
      throw new Error("must not be called in test mode");
    },
    encryptionKey: KEY,
    allowRealPurchases: false,
    pollIntervalMs: 1,
    pollTimeoutMs: 50,
    sleep: async () => {},
    ...over,
  };
}

test("double claim of one signature: one order, even when concurrent", async () => {
  const store = new OrderStore(new MemoryRedis());
  const d = draft("same-signature");
  const results = await Promise.all([claimOrder(store, d), claimOrder(store, d), claimOrder(store, d)]);
  assert.equal(results.filter((r) => r.created).length, 1);
  assert.equal(new Set(results.map((r) => r.orderId)).size, 1);
  const again = await claimOrder(store, d);
  assert.deepEqual(again, { orderId: results[0].orderId, created: false });
});

test("double processing of one order buys one card", async () => {
  const store = new OrderStore(new MemoryRedis());
  const { orderId } = await claimOrder(store, draft());
  const bitrefill = fakeBitrefill();
  const d = deps(store, { bitrefill });
  await Promise.all([processOrder(orderId, d), processOrder(orderId, d)]);
  await processOrder(orderId, d);
  assert.equal(bitrefill.invoicesCreated, 1);
  assert.equal((await store.get(orderId))?.status, "cashback_sent");
});

test("cashback amount in raw units with a multiplier (NFLXx, multiplier 10, 8 decimals)", () => {
  // 5% of $25 = $1.25; at $59.80 per UI unit = 0.0209030 UI; raw = UI / 10 * 1e8 = 209,030.1 -> 209,030
  const r = cashbackRaw({ usdCharged: 25, stockUsdPerUi: 59.8, uiMultiplier: 10, decimals: 8 });
  assert.equal(r.usdValue, 1.25);
  assert.equal(r.amountRaw, 209_030n);
  assert.ok(Math.abs(r.amountUi - 0.0209030) < 1e-9);
});

test("cashback below one raw unit sends one raw unit", () => {
  // 5% of $0.02 = $0.001 of a $224 stock with 6 decimals = 4.46 raw -> 4; at $1,000,000 it would be 0 -> 1
  assert.equal(cashbackRaw({ usdCharged: 0.02, stockUsdPerUi: 224.4, uiMultiplier: 1, decimals: 6 }).amountRaw, 4n);
  assert.equal(cashbackRaw({ usdCharged: 0.02, stockUsdPerUi: 1_000_000, uiMultiplier: 1, decimals: 6 }).amountRaw, 1n);
});

test("cashback_pending when the Slice wallet is short; the card is still delivered", async () => {
  // The pre-send check itself:
  const base = { stockBalanceRaw: 0n, amountRaw: 4n, solLamports: 0, requirementLamports: 2_000_000, transferHookProgram: null, paused: false };
  assert.match(cashbackBlocker(base) ?? "", /does not hold enough of this stock/);
  assert.match(cashbackBlocker({ ...base, stockBalanceRaw: 10n }) ?? "", /not have enough SOL/);
  assert.equal(cashbackBlocker({ ...base, stockBalanceRaw: 10n, solLamports: 2_000_000 }), null);
  assert.match(cashbackBlocker({ ...base, stockBalanceRaw: 10n, solLamports: 2_000_000, paused: true }) ?? "", /paused/);

  // And through the order flow:
  const store = new OrderStore(new MemoryRedis());
  const { orderId } = await claimOrder(store, draft());
  const d = deps(store, {
    sendCashback: async (order) => ({
      status: "pending",
      cashback: { ...order.cashback, attempts: 1, pendingReason: cashbackBlocker(base) ?? undefined },
    }),
  });
  const done = await processOrder(orderId, d);
  assert.equal(done?.status, "cashback_pending");
  assert.match(done?.cashback.pendingReason ?? "", /does not hold enough/);
  assert.ok(done?.card.redemptionEncrypted, "card delivered and stored");
  const redemption = JSON.parse(decryptCode(done!.card.redemptionEncrypted!, KEY, orderId));
  assert.equal(redemption.code, "TEST-CODE-1234");
  assert.equal(redemption.instructions, "Redeem at example.com");
});

test("unfunded stock token: cashback_pending, then cashback:retry sends it once the treasury holds the stock", async () => {
  const store = new OrderStore(new MemoryRedis());
  const { orderId } = await claimOrder(store, draft());
  // The treasury holds none of this stock: the real pre-send check blocks the transfer.
  const unfunded = { stockBalanceRaw: 0n, amountRaw: 4n, solLamports: 2_000_000, requirementLamports: 2_000_000, transferHookProgram: null, paused: false };
  let treasury = unfunded;
  const d = deps(store, {
    sendCashback: async (order) => {
      const blocker = cashbackBlocker(treasury);
      return blocker
        ? { status: "pending", cashback: { ...order.cashback, pendingReason: blocker } }
        : { status: "sent", cashback: { ...order.cashback, pendingReason: undefined, signature: "cb-sig", sentAt: new Date().toISOString() } };
    },
  });
  const first = await processOrder(orderId, d);
  assert.equal(first?.status, "cashback_pending");
  assert.match(first?.cashback.pendingReason ?? "", /does not hold enough of this stock/);
  // What npm run cashback:retry lists:
  assert.deepEqual(await store.idsWithStatus("cashback_pending"), [orderId]);

  // Without the retry flag, a normal re-process leaves it pending.
  assert.equal((await processOrder(orderId, d))?.status, "cashback_pending");

  // treasury:buy funds the token; cashback:retry calls processOrder with retryCashback.
  treasury = { ...unfunded, stockBalanceRaw: 1_000n };
  const retried = await processOrder(orderId, d, { retryCashback: true });
  assert.equal(retried?.status, "cashback_sent");
  assert.deepEqual(await store.idsWithStatus("cashback_pending"), []);
});

test("refund_due when the card purchase fails after payment", async () => {
  const store = new OrderStore(new MemoryRedis());
  const { orderId } = await claimOrder(store, draft());
  const d = deps(store, {
    bitrefill: fakeBitrefill({
      createInvoice: async () => {
        throw new BitrefillError("Bitrefill POST /invoices -> 400: Product out of stock", 400);
      },
    }),
  });
  const done = await processOrder(orderId, d);
  assert.equal(done?.status, "refund_due");
  assert.equal(done?.refund?.reason, "We could not buy your card.");
});

test("refund_due when the provider fails delivery, and when a purchase was interrupted", async () => {
  const store = new OrderStore(new MemoryRedis());
  const a = await claimOrder(store, draft());
  const failed = await processOrder(a.orderId, deps(store, { bitrefill: fakeBitrefill({ getOrder: async () => ({ id: "ord-1", status: "failed" }) }) }));
  assert.equal(failed?.status, "refund_due");

  const b = await claimOrder(store, draft());
  const order = (await store.get(b.orderId))!;
  const lock = (await store.lock(b.orderId, 60))!;
  await store.save({ ...order, card: { ...order.card, purchaseStartedAt: new Date().toISOString() } }, order.status, lock);
  await store.release(lock);
  const bitrefill = fakeBitrefill();
  const interrupted = await processOrder(b.orderId, deps(store, { bitrefill }));
  assert.equal(interrupted?.status, "refund_due");
  assert.equal(bitrefill.invoicesCreated, 0, "never buys a second card after an interrupted purchase");
});

test("real purchases stay off unless explicitly enabled", async () => {
  const store = new OrderStore(new MemoryRedis());
  const { orderId } = await claimOrder(store, { ...draft(), testMode: false });
  const bitrefill = fakeBitrefill();
  const done = await processOrder(orderId, deps(store, { bitrefill }));
  assert.equal(done?.status, "refund_due");
  assert.equal(bitrefill.invoicesCreated, 0);
});

test("code reveal: the paying wallet's signature works, a wrong wallet is refused", () => {
  const ed = () => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const raw = Buffer.from(publicKey.export({ format: "jwk" }).x as string, "base64url");
    return { address: base58Encode(raw), privateKey };
  };
  const payer = ed();
  const other = ed();
  const issuedAt = new Date().toISOString();
  const signAs = (w: typeof payer, wallet: string) => sign(null, Buffer.from(revealMessage("order1", wallet, issuedAt)), w.privateKey).toString("base64");

  assert.deepEqual(checkReveal({ orderId: "order1", orderPayer: payer.address, wallet: payer.address, issuedAt, signatureBase64: signAs(payer, payer.address) }), { ok: true });
  // A different wallet, even with a valid signature of its own:
  assert.deepEqual(
    checkReveal({ orderId: "order1", orderPayer: payer.address, wallet: other.address, issuedAt, signatureBase64: signAs(other, other.address) }),
    { ok: false, reason: "wrong_wallet" },
  );
  // Claiming to be the payer but signed by someone else:
  assert.deepEqual(
    checkReveal({ orderId: "order1", orderPayer: payer.address, wallet: payer.address, issuedAt, signatureBase64: signAs(other, payer.address) }),
    { ok: false, reason: "bad_signature" },
  );
  // An old signature:
  const old = new Date(Date.now() - 10 * 60_000).toISOString();
  const oldSig = sign(null, Buffer.from(revealMessage("order1", payer.address, old)), payer.privateKey).toString("base64");
  assert.deepEqual(checkReveal({ orderId: "order1", orderPayer: payer.address, wallet: payer.address, issuedAt: old, signatureBase64: oldSig }), { ok: false, reason: "expired" });
});

test("gift code encryption is bound to the order", () => {
  const sealed = encryptCode("ABCD-1234", KEY, "order1");
  assert.ok(!sealed.includes("ABCD"));
  assert.equal(decryptCode(sealed, KEY, "order1"), "ABCD-1234");
  assert.throws(() => decryptCode(sealed, KEY, "order2"));
});

test("Bitrefill USDC invoice amount: exact base units, inconsistent amounts refused", () => {
  assert.deepEqual(usdcInvoiceAmount({ address: "Addr", currency: "USDC", amount: "80.50", amount_base: 80_500_000, decimals: 6 }), { address: "Addr", baseUnits: 80_500_000n });
  assert.deepEqual(usdcInvoiceAmount({ address: "Addr", currency: "USDC", amount: "1.000001" }), { address: "Addr", baseUnits: 1_000_001n });
  assert.throws(() => usdcInvoiceAmount({ address: "Addr", currency: "USDC", amount: "80.50", amount_base: 80_000_000, decimals: 6 }), /disagree/);
  assert.throws(() => usdcInvoiceAmount({ address: "Addr", currency: "BTC", price: 100 }), /not USDC/);
});

test("new stock token account size matches the simulated 179 bytes (Token-2022 with hook + pausable)", async () => {
  const { tokenAccountSize, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } = await import("./onchain.ts");
  const xstock = ["metadataPointer", "permanentDelegate", "defaultAccountState", "pausableConfig", "confidentialTransferMint", "transferHook", "scaledUiAmountConfig", "tokenMetadata"];
  assert.equal(tokenAccountSize(TOKEN_2022_PROGRAM_ID, xstock), 179);
  assert.equal(tokenAccountSize(TOKEN_PROGRAM_ID, []), 165);
});

test("a worker that loses its lock cannot broadcast cashback a second time", async () => {
  const redis = new MemoryRedis();
  const store = new OrderStore(redis);
  const { orderId } = await claimOrder(store, draft());
  let broadcasts = 0;
  let workerBResult: Order | null = null;
  const sendCashback: ProcessDeps["sendCashback"] = async (order, persist, beforeBroadcast) => {
    const first = broadcasts === 0 && workerBResult === null;
    const cashback = { ...order.cashback, amountRaw: "5", signature: "cb-sig", attempts: (order.cashback.attempts ?? 0) + 1 };
    if (first) {
      // Worker A stalls here; its lock expires and worker B takes over the order.
      redis.expireNow(`slice:order-lock:${orderId}`);
      workerBResult = await processOrder(orderId, deps(store, { sendCashback: inner }));
    }
    await persist(cashback); // worker A: fenced write fails -> LockLostError, nothing broadcast
    if (await beforeBroadcast("cb-sig", cashback.attempts)) broadcasts++;
    return { status: "sent", cashback };
  };
  const inner: ProcessDeps["sendCashback"] = async (order, persist, beforeBroadcast) => {
    const cashback = { ...order.cashback, amountRaw: "5", signature: "cb-sig-b", attempts: (order.cashback.attempts ?? 0) + 1 };
    await persist(cashback);
    if (await beforeBroadcast("cb-sig-b", cashback.attempts)) broadcasts++;
    return { status: "sent", cashback };
  };
  const a = await processOrder(orderId, deps(store, { sendCashback }));
  assert.equal(broadcasts, 1, "exactly one cashback broadcast");
  assert.equal(workerBResult!.status, "cashback_sent");
  assert.equal(a?.status, "cashback_sent", "worker A returns the state worker B wrote");
  assert.equal((await store.get(orderId))?.cashback.signature, "cb-sig-b");
});

test("fenced writes: a released or expired lock cannot write", async () => {
  const redis = new MemoryRedis();
  const store = new OrderStore(redis);
  const { orderId } = await claimOrder(store, draft());
  const order = (await store.get(orderId))!;
  const lock = (await store.lock(orderId, 60))!;
  redis.expireNow(`slice:order-lock:${orderId}`);
  const other = (await store.lock(orderId, 60))!;
  await assert.rejects(store.save({ ...order, status: "refund_due" }, order.status, lock), LockLostError);
  await assert.rejects(store.extend(lock, 60), LockLostError);
  await store.release(lock); // must not release the other worker's lock
  assert.equal(await store.lock(orderId, 60), null, "the other worker still holds it");
  await store.release(other);
});

test("a claim without an order (crash between steps) is repaired, not lost", async () => {
  const redis = new MemoryRedis();
  const store = new OrderStore(redis);
  await redis.set("slice:payment:crashed-sig", "oCrashedOrder1");
  const r = await claimOrder(store, draft("crashed-sig"));
  assert.deepEqual(r, { orderId: "oCrashedOrder1", created: false });
  const repaired = await store.get("oCrashedOrder1");
  assert.equal(repaired?.status, "paid");
  assert.ok((await store.idsWithStatus("paid")).includes("oCrashedOrder1"));
});

test("order ids never parse as JSON numbers", async () => {
  const { newOrderId } = await import("./process.ts");
  for (let i = 0; i < 50; i++) assert.ok(Number.isNaN(Number(newOrderId())) && /^o/.test(newOrderId()));
});

test("public order never carries redemption details", async () => {
  const store = new OrderStore(new MemoryRedis());
  const { orderId } = await claimOrder(store, draft());
  const done = (await processOrder(orderId, deps(store)))!;
  const pub = JSON.stringify(toPublicOrder(done));
  assert.ok(!pub.includes("TEST-CODE-1234") && !pub.includes("Redeem at example.com") && !pub.includes("redemptionEncrypted"));
  assert.equal(toPublicOrder(done).card.hasRedemption, true);
});

test("real purchase: Slice never pays more than the customer paid, nor the wrong invoice", async () => {
  const base = {
    connection: null as never, // the checks below run before any network use
    slice: { publicKey: null } as never,
    persist: async () => {},
    beforeBroadcast: async () => true,
    maxBaseUnits: 80_000_000n,
    expectedInvoiceId: "inv-1",
  };
  const invoice = (amount_base: number, id = "inv-1") => ({ id, status: "unpaid", payment: { address: "Addr", currency: "USDC", amount_base, decimals: 6 } });
  await assert.rejects(payInvoiceUsdc(invoice(81_000_000), "o1", base), /more than the 80 USDC the customer paid/);
  await assert.rejects(payInvoiceUsdc(invoice(80_000_000, "inv-other"), "o1", base), /does not belong to this order/);
});

test("real purchase: a broadcast payment with unknown outcome waits; refund only once it definitely did not land", async () => {
  const store = new OrderStore(new MemoryRedis());
  const { orderId } = await claimOrder(store, { ...draft(), testMode: false });
  let state: "pending" | "expired" = "pending";
  const bitrefill = fakeBitrefill({
    getProduct: async () => ({ id: "xbox-live-usa", packages: [{ id: "xbox-live-usa<&>80", value: "80" }] }),
    createInvoice: async () => ({ id: "inv-1", status: "unpaid", orders: [{ id: "ord-1", status: "created" }] }),
    getInvoice: async () => ({ id: "inv-1", status: "unpaid", orders: [{ id: "ord-1", status: "created" }] }),
    getOrder: async () => ({ id: "ord-1", status: "created" }),
  });
  const d = deps(store, {
    allowRealPurchases: true,
    bitrefill,
    payInvoice: async (_invoice, _order, persist) => {
      await persist("pay-sig", 1_000);
      throw new InvoicePaymentInFlight("outcome unknown");
    },
    signatureState: async () => state,
  });
  const first = await processOrder(orderId, d);
  assert.equal(first?.status, "card_ordered", "no refund while the payment may still land");
  assert.equal(first?.card.invoicePaymentSignature, "pay-sig");
  state = "expired";
  const second = await processOrder(orderId, d);
  assert.equal(second?.status, "refund_due");
  assert.equal(second?.card.invoiceId, "inv-1", "the same single invoice throughout");
});

test("orders are indexed by payer, newest first, in one lookup", async () => {
  const store = new OrderStore(new MemoryRedis());
  const a = await claimOrder(store, draft("pay-a"));
  await new Promise((r) => setTimeout(r, 5));
  const b = await claimOrder(store, draft("pay-b"));
  await claimOrder(store, { ...draft("pay-c"), payer: "SomeoneElse111111111111111111111111111111111" });
  const mine = await store.ordersForPayer(PAYER);
  assert.deepEqual(mine.map((o) => o.id), [b.orderId, a.orderId]);
  assert.deepEqual(await store.ordersForPayer("NobodyAtAll11111111111111111111111111111111"), []);
});
