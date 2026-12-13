// Cashback amounts and pre-send checks. Pure and portable, unit tested.
import { LEGACY_CASHBACK_RATE } from "../catalogue.ts";

/**
 * Cashback in raw units of the stock token: the order's rate times the USD charged, converted at the
 * stock's USD price per UI unit, then UI to raw with the mint's multiplier
 * (raw = UI / multiplier * 10^decimals). Rounded down, but never below one raw unit.
 */
export function cashbackRaw(opts: {
  usdCharged: number;
  stockUsdPerUi: number;
  uiMultiplier: number;
  decimals: number;
  /** The order's total rate (base plus any boost), as a fraction. Default: the legacy flat 5%. */
  rate?: number;
}): { usdValue: number; amountUi: number; amountRaw: bigint } {
  const rate = opts.rate ?? LEGACY_CASHBACK_RATE;
  if (!(rate >= 0 && rate < 1)) throw new RangeError("Cashback rate must be between 0 and 1.");
  if (!(opts.stockUsdPerUi > 0)) throw new RangeError("Stock price must be positive.");
  const usdValue = opts.usdCharged * rate;
  const exactUi = usdValue / opts.stockUsdPerUi;
  // Round down (raw = UI / multiplier * 10^decimals), so Slice never sends more than the rate.
  const exactRaw = (exactUi / opts.uiMultiplier) * 10 ** opts.decimals;
  let amountRaw = BigInt(Math.floor(exactRaw + 1e-9));
  if (amountRaw < 1n) amountRaw = 1n;
  const amountUi = (Number(amountRaw) * opts.uiMultiplier) / 10 ** opts.decimals;
  return { usdValue, amountUi, amountRaw };
}

export type CashbackPrecheck = {
  stockBalanceRaw: bigint;
  amountRaw: bigint;
  solLamports: number;
  requirementLamports: number;
  /** The mint's transfer hook program, if one is set. */
  transferHookProgram: string | null;
  paused: boolean;
};

/** Why cashback cannot be sent right now, or null when it can. */
export function cashbackBlocker(c: CashbackPrecheck): string | null {
  if (c.paused) return "Transfers of this stock token are paused by its issuer.";
  if (c.transferHookProgram) return "This stock token now requires a transfer hook, which Slice does not support yet.";
  if (c.stockBalanceRaw < c.amountRaw) return "Slice's wallet does not hold enough of this stock token yet.";
  if (c.solLamports < c.requirementLamports) return "Slice's wallet does not have enough SOL for the network fee.";
  return null;
}
