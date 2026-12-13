// Orders on the server: fulfil a verified payment, read an order, reveal its code.
import "server-only";
import { after } from "next/server";
import { Keypair } from "@solana/web3.js";
import { Redis } from "@upstash/redis";
import { findItem } from "@/lib/catalogue";
import { bitrefillClient } from "@/lib/orders/bitrefill";
import { sendCashback } from "@/lib/orders/cashback";
import { boostHooks } from "@/lib/orders/boost";
import { rateFromQuote } from "@/lib/orders/rate";
import { boostLedger } from "@/lib/server/boost";
import { decryptCode } from "@/lib/orders/crypto";
import { payInvoiceUsdc } from "@/lib/orders/invoice-payment";
import { signatureState } from "@/lib/orders/onchain";
import { claimOrder, processOrder, type ProcessDeps } from "@/lib/orders/process";
import { base58Decode, checkReveal } from "@/lib/orders/reveal";
import { OrderStore } from "@/lib/orders/store";
import { toPublicOrder, type Order, type PublicOrder, type Redemption } from "@/lib/orders/types";
import type { VerifyResponse } from "@/lib/api-types";
import { eurPerUsd, getCoinPrices, getOnchainPrices } from "@/lib/server/coingecko";
import {
  allowRealPurchases,
  bitrefillApiKey,
  kvConfig,
  orderEncryptionKey,
  sliceWalletAddress,
  sliceWalletSecret,
} from "@/lib/server/env";
import { InvalidReferenceError, verifyPayment } from "@/lib/server/pay";
import { readReference } from "@/lib/server/quote-reference";
import { rpc } from "@/lib/server/solana-balances";

let store: OrderStore | null = null;
export function orderStore(): OrderStore {
  return (store ??= new OrderStore(new Redis(kvConfig())));
}

let slice: Keypair | null = null;
function sliceKeypair(): Keypair {
  if (slice) return slice;
  const kp = Keypair.fromSecretKey(base58Decode(sliceWalletSecret()));
  if (kp.publicKey.toBase58() !== sliceWalletAddress()) {
    throw new Error("SLICE_WALLET_SECRET does not match SLICE_WALLET_ADDRESS.");
  }
  return (slice = kp);
}

const log = (line: string) => console.log(`[order] ${line}`);

function processDeps(): ProcessDeps {
  const connection = rpc();
  return {
    store: orderStore(),
    bitrefill: bitrefillClient(bitrefillApiKey()),
    sendCashback: (order, persist, beforeBroadcast) =>
      sendCashback(order, {
        connection,
        slice: sliceKeypair(),
        stockUsdPerUi: async (coingeckoId) => {
          const price = (await getCoinPrices()).prices[coingeckoId]?.usd;
          if (!price) throw new Error(`No CoinGecko price for ${coingeckoId}.`);
          return price;
        },
        // Sanity check: onchain price per raw whole token, divided by the multiplier = per UI unit.
        referenceUsdPerUi: async (mint, uiMultiplier) => {
          const p = (await getOnchainPrices([mint])).get(mint);
          return p ? p.usd / uiMultiplier : null;
        },
        persist,
        beforeBroadcast,
        log,
      }),
    payInvoice: (invoice, order, persist, beforeBroadcast) =>
      payInvoiceUsdc(invoice, order.id, {
        connection,
        slice: sliceKeypair(),
        persist,
        beforeBroadcast: (signature) => beforeBroadcast(signature, "invoice"),
        // Never pay Bitrefill more than the customer paid Slice.
        maxBaseUnits: BigInt(order.payment.usdcReceivedRaw),
        expectedInvoiceId: order.card.invoiceId ?? "",
        log,
      }),
    signatureState: (signature, lastValidBlockHeight) => signatureState(connection, signature, lastValidBlockHeight),
    encryptionKey: orderEncryptionKey(),
    allowRealPurchases: allowRealPurchases(),
    log,
    boost: boostHooks(boostLedger()),
  };
}

/** Runs order processing after the response; safe to call repeatedly (a lock keeps one worker). */
export function scheduleProcessing(orderId: string, opts: { retryCashback?: boolean } = {}) {
  after(async () => {
    try {
      await processOrder(orderId, processDeps(), opts);
    } catch (e) {
      console.error(`[order] processing ${orderId} stopped: ${e instanceof Error ? e.message : e}`);
    }
  });
}

export type FulfilResult =
  | { state: "ordered"; orderId: string }
  | { state: "finalizing" }
  | { state: "not_paid"; reason: string; message: string };

/**
 * Re-verifies the payment at finalized commitment, claims its signature (one order per payment),
 * and starts buying the card.
 */
export async function fulfilPayment(signature: string, referenceToken: string): Promise<FulfilResult> {
  const ref = readReference(referenceToken);
  if (!ref) throw new InvalidReferenceError("The payment reference is invalid.");
  // Shortcut only when the order really exists; otherwise verify and let claimOrder repair it.
  const existing = await orderStore().orderIdForSignature(signature);
  if (existing && (await orderStore().get(existing))) {
    scheduleProcessing(existing);
    return { state: "ordered", orderId: existing };
  }

  const finalized: VerifyResponse = await verifyPayment(signature, referenceToken, "finalized");
  if (!finalized.paid) {
    if (finalized.reason === "not_found") {
      const confirmed = await verifyPayment(signature, referenceToken, "confirmed");
      // Landed and confirmed, not finalized yet (about 13 seconds): the client asks again.
      if (confirmed.paid) return { state: "finalizing" };
      return { state: "not_paid", reason: confirmed.reason, message: confirmed.message };
    }
    return { state: "not_paid", reason: finalized.reason, message: finalized.message };
  }

  const item = findItem(ref.item);
  if (!item) throw new InvalidReferenceError("The payment reference names an unknown item.");
  const { currency } = item.bitrefill;
  let listPriceUsd = Number(ref.usdcDueRaw) / 1e6; // display only: fall back to the charge if prices are down
  try {
    listPriceUsd = currency === "USD" ? ref.package : ref.package / eurPerUsd(await getCoinPrices());
  } catch (e) {
    console.error(`[order] list price unavailable: ${e instanceof Error ? e.message : e}`);
  }
  const { orderId, created } = await claimOrder(orderStore(), {
    signature,
    testMode: ref.testMode,
    item: { id: item.id, name: item.name, cardLabel: item.cardLabel, company: item.stock.company },
    package: { value: ref.package, currency },
    payer: ref.payer,
    payment: {
      mint: ref.mint,
      amountRaw: ref.payRaw,
      usdcDueRaw: ref.usdcDueRaw,
      usdcReceivedRaw: finalized.usdcReceivedRaw,
      usdCharged: Number(ref.usdcDueRaw) / 1e6,
      listPriceUsd: Math.round(listPriceUsd * 100) / 100,
    },
    card: { productId: item.bitrefill.productId },
    // The rate the quote promised (and the boost it holds), honoured whatever the pool says now.
    cashback: { mint: item.stock.solanaMint, attempts: 0, rate: rateFromQuote(ref.cb, ref.id, ref.iat) },
  });
  log(`${created ? "created" : "found"} order ${orderId} for payment ${signature.slice(0, 12)}…`);
  scheduleProcessing(orderId);
  return { state: "ordered", orderId };
}

const RESUMABLE = new Set<Order["status"]>(["paid", "card_ordered", "card_delivered"]);
const RESUME_AFTER_MS = 20_000;

/** The order as the browser may see it (never the code). Resumes stalled processing. */
export async function getPublicOrder(id: string): Promise<PublicOrder | null> {
  const order = await orderStore().get(id);
  if (!order) return null;
  if (RESUMABLE.has(order.status) && Date.now() - Date.parse(order.updatedAt) > RESUME_AFTER_MS) scheduleProcessing(id);
  return toPublicOrder(order);
}

export type RevealResult =
  | { ok: true; redemption: Redemption }
  | { ok: false; status: number; reason: string; message: string };

/** Returns the gift code only to the paying wallet, proven by a fresh signed message. */
export async function revealCode(id: string, wallet: string, issuedAt: string, signatureBase64: string): Promise<RevealResult> {
  const order = await orderStore().get(id);
  if (!order) return { ok: false, status: 404, reason: "not_found", message: "No such order." };
  const check = checkReveal({ orderId: id, orderPayer: order.payer, wallet, issuedAt, signatureBase64 });
  if (!check.ok) {
    const messages = {
      wrong_wallet: "Connect the wallet that paid for this card to reveal its code.",
      bad_signature: "The wallet signature could not be verified.",
      expired: "The signature expired. Try again.",
      bad_time: "The signature time is invalid. Try again.",
    } as const;
    log(`reveal refused for order ${id}: ${check.reason}`);
    return { ok: false, status: 403, reason: check.reason, message: messages[check.reason] };
  }
  if (!order.card.redemptionEncrypted) return { ok: false, status: 404, reason: "no_code", message: "This card is not delivered yet." };
  log(`redemption details revealed for order ${id}`);
  return { ok: true, redemption: JSON.parse(decryptCode(order.card.redemptionEncrypted, orderEncryptionKey(), id)) as Redemption };
}
