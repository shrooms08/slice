import { ratePercent } from "@/lib/catalogue";

export type ShownRate = { base: number; boost: number; total: number; noBoost?: "pool" | "cap" };

const REASON = {
  pool: "Launch boost pool is used up",
  cap: "You have reached this month's boost limit",
} as const;

/**
 * The cashback rate for this order and one short breakdown: "1% Slice rate + 2% launch boost", or,
 * without a boost, the base rate and why in plain words.
 */
export function CashbackRate({ rate, locked }: { rate: ShownRate; locked: boolean }) {
  const boosted = rate.boost > 0;
  return (
    <div className="cashback-rate flex flex-col gap-1">
      <p className="text-[15px] font-semibold text-[var(--off-white)]">
        Cashback for this order: <span className="tnum">{ratePercent(rate.total)}</span>
        {locked && <span className="label-dark font-normal"> (locked in)</span>}
      </p>
      <p className="body-dark text-[14px]">
        {boosted ? (
          <>
            {ratePercent(rate.base)} Slice rate + {ratePercent(rate.boost)} launch boost
          </>
        ) : (
          <>
            {ratePercent(rate.base)} Slice rate
            {rate.noBoost ? `. ${REASON[rate.noBoost]}` : ""}
          </>
        )}
      </p>
    </div>
  );
}
