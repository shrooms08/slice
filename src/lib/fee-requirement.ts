// SOL a payer must hold for a payment transaction, on top of what it pays. Pure, unit tested.
// The inputs (rent, compute budget, created accounts) come from RPC and from the transaction itself.

/** Solana's base fee per signature. */
export const LAMPORTS_PER_SIGNATURE = 5_000;
/** Safety margin on top of the computed requirement: 0.0005 SOL. */
export const SAFETY_MARGIN_LAMPORTS = 500_000;
export const LAMPORTS_PER_SOL = 1_000_000_000;
/** The priority fee never exceeds this, so a test payment never gets expensive: 0.0001 SOL. */
export const PRIORITY_FEE_CAP_LAMPORTS = 100_000;
/** Lowest compute unit price Slice sets, so a payment is never sent with no priority at all. */
export const PRIORITY_FLOOR_MICROLAMPORTS = 10_000;

export type RequirementInput = {
  /** Signatures the transaction requires (1: the payer). */
  signatures: number;
  /** Compute unit limit the transaction sets. */
  computeUnitLimit: number;
  /** Compute unit price the transaction sets, in micro-lamports. 0 if none. */
  microLamportsPerComputeUnit: number;
  /** Rent for each account the transaction creates that the payer funds. */
  createdAccountRents: number[];
  /** Minimum balance the payer's own (system, 0-byte) account must keep to stay rent exempt. */
  payerRentExemptMinimum: number;
  marginLamports?: number;
};

export type Requirement = {
  baseFee: number;
  priorityFee: number;
  /** baseFee + priorityFee. */
  networkFee: number;
  rent: number;
  payerRentExemptMinimum: number;
  margin: number;
  /** Everything above: SOL the payer needs besides the amount it pays. */
  total: number;
};

export function priorityFeeLamports(computeUnitLimit: number, microLamportsPerComputeUnit: number): number {
  return Math.ceil((computeUnitLimit * microLamportsPerComputeUnit) / 1_000_000);
}

/**
 * Compute unit price to set: the highest network suggestion (never below the floor), lowered if
 * needed so that limit * price stays within PRIORITY_FEE_CAP_LAMPORTS.
 */
export function cappedComputeUnitPrice(suggestions: number[], computeUnitLimit: number): number {
  const wanted = Math.max(PRIORITY_FLOOR_MICROLAMPORTS, ...suggestions.filter((s) => Number.isFinite(s) && s > 0));
  const ceiling = Math.floor((PRIORITY_FEE_CAP_LAMPORTS * 1_000_000) / Math.max(computeUnitLimit, 1));
  return Math.max(0, Math.min(Math.round(wanted), ceiling));
}

export function solRequirement(input: RequirementInput): Requirement {
  const baseFee = LAMPORTS_PER_SIGNATURE * input.signatures;
  const priorityFee = priorityFeeLamports(input.computeUnitLimit, input.microLamportsPerComputeUnit);
  const rent = input.createdAccountRents.reduce((sum, r) => sum + r, 0);
  const margin = input.marginLamports ?? SAFETY_MARGIN_LAMPORTS;
  const networkFee = baseFee + priorityFee;
  return {
    baseFee,
    priorityFee,
    networkFee,
    rent,
    payerRentExemptMinimum: input.payerRentExemptMinimum,
    margin,
    total: networkFee + rent + input.payerRentExemptMinimum + margin,
  };
}

export type Affordability = { ok: true } | { ok: false; reason: "balance" | "sol_fees" };

/**
 * Whether a wallet can make a payment.
 * SOL: SOL balance >= amount + requirement.
 * Other tokens: token balance >= amount, and SOL balance >= requirement.
 */
export function affordability(opts: {
  payWithSol: boolean;
  /** Raw units of the token paid (lamports when paying with SOL). */
  balanceRaw: bigint;
  amountRaw: bigint;
  solLamports: bigint;
  requirementLamports: number;
}): Affordability {
  const requirement = BigInt(opts.requirementLamports);
  if (opts.payWithSol) {
    return opts.solLamports >= opts.amountRaw + requirement ? { ok: true } : { ok: false, reason: "balance" };
  }
  if (opts.balanceRaw < opts.amountRaw) return { ok: false, reason: "balance" };
  if (opts.solLamports < requirement) return { ok: false, reason: "sol_fees" };
  return { ok: true };
}

export function lamportsToSol(lamports: number | bigint): number {
  return Number(lamports) / LAMPORTS_PER_SOL;
}
