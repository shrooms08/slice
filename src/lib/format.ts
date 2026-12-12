import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import type { Currency } from "@/lib/catalogue";

export function shortenAddress(address: string, chars = 4): string {
  return address.length <= chars * 2 + 3 ? address : `${address.slice(0, chars)}...${address.slice(-chars)}`;
}

export function formatSol(lamports: number, maxDecimals = 4): string {
  return (lamports / LAMPORTS_PER_SOL).toLocaleString("en-US", { maximumFractionDigits: maxDecimals });
}

/** "$79.99", "€25", "€2.50". Whole amounts drop the cents unless `cents` is set ("$4.00"). */
export function formatMoney(value: number, currency: Currency, { cents = false } = {}): string {
  const whole = !cents && Number.isInteger(value);
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(value);
}

/** Price of a whole catalogue item: a single price, or "€5 – €50" for a range. */
export function formatPriceRange(values: readonly number[], currency: Currency): string {
  const min = Math.min(...values);
  const max = Math.max(...values);
  return min === max ? formatMoney(min, currency) : `${formatMoney(min, currency)} – ${formatMoney(max, currency)}`;
}

/** Token amounts: up to 6 significant digits after the point, never scientific notation. */
export function formatTokenAmount(value: number): string {
  if (!Number.isFinite(value)) return "–";
  const decimals = value >= 1 ? 4 : Math.min(9, Math.max(2, 1 - Math.floor(Math.log10(value)) + 4));
  return value.toLocaleString("en-US", { maximumFractionDigits: decimals });
}

export function formatPercent(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "–";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(2)}%`;
}

/** Money that stays readable below one cent ("$0.0019" rather than "$0.00"). */
export function formatMoneyPrecise(value: number, currency: Currency): string {
  if (value === 0 || Math.abs(value) >= 0.01) return formatMoney(Math.round(value * 100) / 100, currency, { cents: true });
  const symbol = currency === "USD" ? "$" : "€";
  return `${symbol}${value.toLocaleString("en-US", { maximumSignificantDigits: 2 })}`;
}
