// Order records. Portable: imported by the Next app and by the Node scripts in /scripts.
import type { AppliedRate } from "./rate.ts";

export type OrderStatus =
  | "paid"
  | "card_ordered"
  | "card_delivered"
  | "cashback_sent"
  | "cashback_pending"
  | "refund_due";

export type Order = {
  /** Random id used in /orders/<id>. */
  id: string;
  /** The payment transaction's signature: one order per payment. */
  signature: string;
  status: OrderStatus;
  testMode: boolean;
  createdAt: string;
  updatedAt: string;
  item: { id: string; name: string; cardLabel: string; company: string };
  /** The card the customer paid for, in its own currency. */
  package: { value: number; currency: "USD" | "EUR" };
  payer: string;
  payment: {
    mint: string;
    amountRaw: string;
    usdcDueRaw: string;
    usdcReceivedRaw: string;
    /** USD actually charged (the USDC due). */
    usdCharged: number;
    /** The card's list price in USD (EUR cards converted at payment time). */
    listPriceUsd: number;
  };
  card: {
    productId: string;
    packageId?: string;
    /** Set just before the Bitrefill invoice is created: detects an interrupted purchase. */
    purchaseStartedAt?: string;
    invoiceId?: string;
    bitrefillOrderId?: string;
    invoiceStatus?: string;
    orderStatus?: string;
    /** Real purchases only: the USDC payment from Slice to Bitrefill. */
    invoicePaymentSignature?: string;
    invoicePaymentLastValidBlockHeight?: number;
    /**
     * Everything needed to redeem the card ({ code, pin, link, instructions }), sealed with
     * AES-256-GCM. Never stored in plain text and never sent to the browser without the payer's
     * signed proof (the order id is not secret).
     */
    redemptionEncrypted?: string;
    deliveredAt?: string;
    /** Real mode: the card was paid for but not delivered in time; support must check. */
    needsSupport?: string;
  };
  cashback: {
    mint: string;
    tokenProgram?: string;
    decimals?: number;
    uiMultiplier?: number;
    stockPriceUsd?: number;
    /**
     * The rate this order earns (base, boost, total), locked in its signed quote. Missing on orders
     * made before per-brand rates: those earn and show the flat 5% they were promised.
     */
    rate?: AppliedRate;
    /** The rate times the USD charged. */
    usdValue?: number;
    /** The rate times the card's list price in USD: shown in test mode. */
    listPriceUsdValue?: number;
    amountRaw?: string;
    amountUi?: number;
    /** Set before broadcasting, so a resumed run checks it instead of sending twice. */
    signature?: string;
    lastValidBlockHeight?: number;
    sentAt?: string;
    pendingReason?: string;
    attempts: number;
  };
  refund?: { reason: string; at: string };
};

/** The card's redemption details, as sealed in redemptionEncrypted and returned by /reveal. */
export type Redemption = { code: string | null; pin: string | null; link: string | null; instructions: string | null };

/** What the browser may see without proof of payment: no redemption details at all. */
export type PublicOrder = Omit<Order, "card"> & {
  card: Omit<Order["card"], "redemptionEncrypted"> & { hasRedemption: boolean };
};

export function toPublicOrder(order: Order): PublicOrder {
  const { redemptionEncrypted, ...card } = order.card;
  return { ...order, card: { ...card, hasRedemption: Boolean(redemptionEncrypted) } };
}
