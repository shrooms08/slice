// Treasury funding math for the operator scripts (treasury:buy, treasury:fund-all,
// treasury:status). Pure, unit tested. The app itself does not use this module.
import { uiToRaw } from "./units.ts";

export const PAY_WITH = ["usdc", "usdg", "sol"] as const;
export type PayWith = (typeof PAY_WITH)[number];

/** Global Dollar (USDG) on Solana, a Token-2022 mint. Checked against CoinGecko at run time. */
export const USDG_MINT = "2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH";
export const USDG_COIN_ID = "global-dollar";
export const WRAPPED_SOL_MINT = "So11111111111111111111111111111111111111112";
/** A plain Token program account (wrapped SOL, USDC). */
export const TOKEN_ACCOUNT_SIZE = 165;
/** Default dollar amount bought per stock token. */
export const DEFAULT_FUND_USD = 0.02;

/** Parses "--pay <value>"; usdc when absent. Returns null for an unknown value. */
export function parsePay(value: string | undefined): PayWith | null {
  if (value === undefined) return "usdc";
  const v = value.toLowerCase();
  return (PAY_WITH as readonly string[]).includes(v) ? (v as PayWith) : null;
}

/** Parses a positive dollar amount with at most 6 decimals ("0.02"). Null when invalid. */
export function parseUsd(text: string | undefined): number | null {
  if (!text || !/^\d+(\.\d{1,6})?$/.test(text)) return null;
  const n = Number(text);
  return n > 0 ? n : null;
}

/** Raw units of a token worth `usd` at `priceUsd` per UI unit (scaled UI amount and decimals applied). */
export function usdToRaw(usd: number, priceUsd: number, uiMultiplier: number, decimals: number): bigint {
  if (!(priceUsd > 0) || !Number.isFinite(priceUsd)) throw new RangeError(`Invalid price: ${priceUsd}`);
  return uiToRaw(usd / priceUsd, uiMultiplier, decimals);
}

// ---------- Token-2022 transfer fee ----------

export type TransferFee = { basisPoints: number; maximumFee: bigint };
type FeeEntry = { epoch: number | string; transferFeeBasisPoints: number | string; maximumFee: number | string };
/** The parsed transferFeeConfig extension state, as getParsedAccountInfo returns it. */
export type TransferFeeConfig = { olderTransferFee: FeeEntry; newerTransferFee: FeeEntry } | null;

/** The fee in force at `epoch`: the newer entry once its epoch has started, else the older one. */
export function transferFeeAt(config: TransferFeeConfig, epoch: number): TransferFee {
  if (!config) return { basisPoints: 0, maximumFee: 0n };
  const e = epoch >= Number(config.newerTransferFee.epoch) ? config.newerTransferFee : config.olderTransferFee;
  return { basisPoints: Number(e.transferFeeBasisPoints), maximumFee: BigInt(e.maximumFee) };
}

/** The fee withheld on a transfer of `amount` raw units: ceil(amount * bps / 10000), capped. */
export function transferFeeOn(amount: bigint, fee: TransferFee): bigint {
  if (fee.basisPoints <= 0 || amount <= 0n) return 0n;
  const raw = (amount * BigInt(fee.basisPoints) + 9_999n) / 10_000n;
  return raw > fee.maximumFee ? fee.maximumFee : raw;
}

/** The smallest amount to send so that `net` arrives after the transfer fee. */
export function grossUpForFee(net: bigint, fee: TransferFee): bigint {
  if (fee.basisPoints <= 0 || net <= 0n) return net;
  const candidates = [net + fee.maximumFee];
  if (fee.basisPoints < 10_000) candidates.push((net * 10_000n + BigInt(10_000 - fee.basisPoints) - 1n) / BigInt(10_000 - fee.basisPoints));
  let best = -1n;
  for (let g of candidates) {
    while (g - transferFeeOn(g, fee) < net) g++;
    if (best < 0n || g < best) best = g;
  }
  return best;
}

// ---------- affordability ----------

/** What one buy costs the Slice wallet. Lamports as numbers (well under 2^53). */
export type BuyCost = {
  /** Raw units of the pay token spent (lamports when paying with SOL). */
  payRaw: bigint;
  payIsSol: boolean;
  /** Network fee: base fee plus the priority fee cap. */
  feeLamports: number;
  /** Rent for accounts the buy creates and keeps (the stock token account). */
  newAccountRent: number;
  /** Rent for accounts created and closed in the same transaction (wrapped SOL): needed up front, refunded. */
  tempAccountRent: number;
};

export type WalletFunds = {
  solLamports: bigint;
  /** Raw balance of the pay token. Ignored when paying with SOL. */
  payRaw: bigint;
};

export type Affordable =
  | { ok: true; solNeeded: bigint; payNeeded: bigint; solAfter: bigint }
  | { ok: false; reason: "pay_token" | "sol"; solNeeded: bigint; payNeeded: bigint; solAfter: bigint };

/**
 * Whether one buy is affordable and leaves `reserveLamports` (the wallet's rent-exempt minimum
 * plus the safety margin) in the wallet. SOL needed up front: the SOL paid in, the fee, new
 * account rent, temporary account rent and the reserve. SOL after: the temporary rent comes back.
 */
export function checkBuy(funds: WalletFunds, cost: BuyCost, reserveLamports: number): Affordable {
  return checkPlan(funds, [cost], reserveLamports);
}

/**
 * Whether a series of buys, run one at a time, is affordable. Pay token: the sum of the inputs.
 * SOL: the SOL paid in, every fee and every new account's rent, plus the largest temporary rent
 * (each buy's temporary account is closed before the next starts), plus the reserve.
 */
export function checkPlan(funds: WalletFunds, costs: BuyCost[], reserveLamports: number): Affordable {
  let solSpent = 0n;
  let payNeeded = 0n;
  let temp = 0;
  for (const c of costs) {
    solSpent += BigInt(c.feeLamports + c.newAccountRent) + (c.payIsSol ? c.payRaw : 0n);
    if (!c.payIsSol) payNeeded += c.payRaw;
    temp = Math.max(temp, c.tempAccountRent);
  }
  const solNeeded = solSpent + BigInt(temp) + BigInt(reserveLamports);
  const solAfter = funds.solLamports - solSpent;
  if (payNeeded > funds.payRaw) return { ok: false, reason: "pay_token", solNeeded, payNeeded, solAfter };
  if (funds.solLamports < solNeeded) return { ok: false, reason: "sol", solNeeded, payNeeded, solAfter };
  return { ok: true, solNeeded, payNeeded, solAfter };
}
