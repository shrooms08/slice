// My Slices: valuing stock-token holdings and the plain headline per item. Pure, unit tested.
import type { CatalogueItem, Currency } from "./catalogue.ts";

export type Holding = {
  itemId: string;
  symbol: string;
  company: string;
  /** In UI units (what wallets display), after the mint's multiplier. */
  amount: number;
  /** Price per UI unit. */
  price: { usd: number; eur: number };
  value: { usd: number; eur: number };
  change24hPct: number | null;
};

export function holdingValue(amount: number, price: { usd: number; eur: number }) {
  return { usd: amount * price.usd, eur: amount * price.eur };
}

function money(value: number, currency: Currency): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
}

/** Two significant digits for tiny values, so they never read as zero: 0.0024. */
function tiny(v: number): string {
  return v.toLocaleString("en-US", { maximumSignificantDigits: 2 });
}

/** Percent with sensible precision: "0.0024%", "0.62%", "12.5%", "140%". */
function percent(p: number): string {
  if (p >= 100) return `${Math.round(p)}%`;
  if (p >= 10) return `${p.toFixed(1)}%`;
  if (p >= 0.01 || p === 0) return `${p.toFixed(2)}%`;
  return `${tiny(p)}%`;
}

/** Months with sensible precision: "0.00031", "0.05", "1.3", "12". */
function months(m: number): string {
  if (m >= 10) return String(Math.round(m));
  if (m >= 1) return m.toFixed(1);
  if (m >= 0.01 || m === 0) return m.toFixed(2);
  return tiny(m);
}

export type Headline = { text: string; basis: string | null };

/**
 * The plain headline for an item held. GTA 6: share of one copy at its price. Subscriptions:
 * months of the service at a typical monthly plan price (in the plan's own currency).
 */
export function headline(item: Pick<CatalogueItem, "slice" | "stock" | "bitrefill">, value: { usd: number; eur: number }): Headline {
  const s = item.slice;
  const inCurrency = (c: Currency) => (c === "USD" ? value.usd : value.eur);
  if (s.kind === "product") {
    const share = (inCurrency(s.currency) / s.price) * 100;
    return { text: `Your ${item.stock.company} slice is worth ${percent(share)} of a copy of ${s.product}`, basis: null };
  }
  if (s.kind === "card") {
    // A share of the card's smallest denomination, in the card's own currency.
    const smallest = Math.min(...item.bitrefill.packages);
    const share = (inCurrency(item.bitrefill.currency) / smallest) * 100;
    const face = Number.isInteger(smallest)
      ? new Intl.NumberFormat("en-US", { style: "currency", currency: item.bitrefill.currency, maximumFractionDigits: 0 }).format(smallest)
      : money(smallest, item.bitrefill.currency);
    return { text: `Your ${item.stock.company} slice is worth ${percent(share)} of a ${face} ${s.brand} card`, basis: null };
  }
  const m = inCurrency(s.currency) / s.monthlyPrice;
  return {
    text: `Your slices are worth ${months(m)} ${m >= 0.995 && m < 1.005 ? "month" : "months"} of ${s.service}`,
    basis:
      s.priceCheck === "official"
        ? `based on a ${money(s.monthlyPrice, s.currency)}/month plan`
        : `based on an example plan price of ${money(s.monthlyPrice, s.currency)}/month`,
  };
}

export function totals(holdings: Holding[]): { usd: number; eur: number; change24hPct: number | null } {
  const usd = holdings.reduce((sum, h) => sum + h.value.usd, 0);
  const eur = holdings.reduce((sum, h) => sum + h.value.eur, 0);
  // Value-weighted 24h change of the whole portfolio.
  const weighted = holdings.filter((h) => h.change24hPct != null && h.value.usd > 0);
  const base = weighted.reduce((sum, h) => sum + h.value.usd, 0);
  const change = base > 0 ? weighted.reduce((sum, h) => sum + h.value.usd * (h.change24hPct as number), 0) / base : null;
  return { usd, eur, change24hPct: change };
}
