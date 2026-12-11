// Bitrefill API v2 client (https://docs.bitrefill.com). Portable. Response shapes as observed on
// the live API: invoice.orders[], order.redemption_info = { code, instructions, other, extra_fields },
// invoice status "all_delivered" when finished; crypto payment details in invoice.payment
// (address, currency, price in base units, amount as a decimal string, amount_base, decimals).

const BASE_URL = "https://api.bitrefill.com/v2";

export type BitrefillPayment = {
  method?: string;
  address?: string;
  currency?: string;
  price?: number;
  amount?: string;
  amount_base?: number;
  decimals?: number;
  status?: string;
};

export type BitrefillOrder = {
  id: string;
  status: string;
  product?: { id?: string; value?: string; currency?: string };
  redemption_info?: { code?: string; pin?: string; link?: string; instructions?: string; other?: string } | string;
};

export type BitrefillInvoice = {
  id: string;
  status: string;
  payment?: BitrefillPayment;
  orders?: BitrefillOrder[];
};

export type BitrefillProduct = {
  id: string;
  currency?: string;
  packages?: { id: string; value: string | number; amount?: number }[];
};

export class BitrefillError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "BitrefillError";
    this.status = status;
  }
}

export type BitrefillClient = {
  getProduct(id: string): Promise<BitrefillProduct>;
  createInvoice(body: Record<string, unknown>): Promise<BitrefillInvoice>;
  getInvoice(id: string): Promise<BitrefillInvoice>;
  getOrder(id: string): Promise<BitrefillOrder>;
};

export function bitrefillClient(apiKey: string): BitrefillClient {
  async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(BASE_URL + path, {
        method,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new BitrefillError(`Bitrefill ${method} ${path.split("?")[0]} did not respond.`, 0);
    }
    const text = await res.text();
    let json: { data?: T; message?: string; error_code?: string } | null = null;
    try {
      json = JSON.parse(text);
    } catch {}
    if (!res.ok) {
      const msg = json?.message ?? json?.error_code ?? text.slice(0, 200);
      throw new BitrefillError(`Bitrefill ${method} ${path.split("?")[0]} -> ${res.status}: ${msg}`, res.status);
    }
    if (!json?.data) throw new BitrefillError(`Bitrefill ${method} ${path.split("?")[0]} returned no data.`, res.status);
    return json.data;
  }
  return {
    getProduct: (id) => call<BitrefillProduct>("GET", `/products/${encodeURIComponent(id)}`),
    createInvoice: (body) => call<BitrefillInvoice>("POST", "/invoices", body),
    getInvoice: (id) => call<BitrefillInvoice>("GET", `/invoices/${encodeURIComponent(id)}`),
    getOrder: (id) => call<BitrefillOrder>("GET", `/orders/${encodeURIComponent(id)}`),
  };
}

/** The cheapest package of a product (used for the test product). */
export function cheapestPackage(product: BitrefillProduct): string | null {
  const pkgs = [...(product.packages ?? [])].sort((a, b) => Number(a.value) - Number(b.value));
  return pkgs[0]?.id ?? null;
}

/** The package matching a face value, e.g. 25 for "netflix-eu<&>25". */
export function packageForValue(product: BitrefillProduct, value: number): string | null {
  return product.packages?.find((p) => Number(p.value) === value)?.id ?? null;
}

export const INVOICE_FAILED = new Set(["blocked", "denied", "payment_error", "expired", "refunded", "failed"]);
export const ORDER_FAILED = new Set(["failed", "refunded"]);

/** Everything a delivered order carries for redeeming it. A plain-string redemption_info is instructions. */
export function redemption(order: BitrefillOrder): { code: string | null; pin: string | null; link: string | null; instructions: string | null } {
  const ri = order.redemption_info;
  if (!ri) return { code: null, pin: null, link: null, instructions: null };
  if (typeof ri === "string") return { code: null, pin: null, link: null, instructions: ri };
  return { code: ri.code ?? null, pin: ri.pin ?? null, link: ri.link ?? null, instructions: ri.instructions ?? null };
}

/**
 * Exact USDC base units (6 decimals) an invoice asks for. Prefers amount_base, cross-checks it
 * against the decimal amount, and refuses anything inconsistent rather than guessing.
 */
export function usdcInvoiceAmount(payment: BitrefillPayment | undefined): { address: string; baseUnits: bigint } {
  if (!payment?.address) throw new Error("Invoice has no payment address.");
  if ((payment.currency ?? "").toUpperCase() !== "USDC") throw new Error(`Invoice currency is ${payment.currency}, not USDC.`);
  const decimals = payment.decimals ?? 6;
  if (decimals !== 6) throw new Error(`Unexpected USDC decimals ${decimals}.`);
  const fromBase = payment.amount_base ?? payment.price;
  const fromDecimal = payment.amount ? decimalToBase(payment.amount, 6) : null;
  if (fromBase == null && fromDecimal == null) throw new Error("Invoice has no payment amount.");
  const base = fromBase != null ? BigInt(fromBase) : (fromDecimal as bigint);
  if (fromDecimal != null && fromDecimal !== base) {
    throw new Error(`Invoice amounts disagree: ${base} base units vs ${payment.amount}.`);
  }
  if (base <= 0n) throw new Error("Invoice amount is not positive.");
  return { address: payment.address, baseUnits: base };
}

function decimalToBase(amount: string, decimals: number): bigint {
  if (!/^\d+(\.\d+)?$/.test(amount)) throw new Error(`Invalid amount "${amount}".`);
  const [whole, frac = ""] = amount.split(".");
  if (frac.length > decimals) throw new Error(`Amount "${amount}" has more than ${decimals} decimals.`);
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
}
