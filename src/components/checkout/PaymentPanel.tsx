"use client";

import { formatTokenAmount } from "@/lib/format";
import { solscanTxUrl } from "@/lib/payment";
import type { FulfilState } from "./useFulfil";
import type { PaymentState } from "./usePayment";

type Props = {
  state: PaymentState;
  canPay: boolean;
  payLabel: string;
  /** "≈ 1.3853 SOL" for the selected token, before the final price. */
  estimate: string | null;
  /** The same estimate unrounded, shown as a tooltip. */
  estimateExact?: string | null;
  onPay: () => void;
  onRecheck: () => void;
  fulfil: FulfilState;
  onRetryFulfil: () => void;
};

export function exactAmount(amount: number, decimals: number): string {
  return amount.toLocaleString("en-US", { maximumFractionDigits: Math.min(Math.max(decimals, 2), 12) });
}

function SolscanLink({ signature }: { signature: string }) {
  return (
    <a href={solscanTxUrl(signature)} target="_blank" rel="noopener" className="link-under text-[13px] text-[var(--grey-200)]">
      View the transaction on Solscan
    </a>
  );
}

/** 3-segment progress: Price, Approve, Confirm. Fills 60% while a step runs, 100% when done. */
function Steps({ fill, label }: { fill: [number, number, number]; label: string }) {
  return (
    <div className="flex min-h-5 items-center gap-3 px-1 pt-0.5">
      <div className="grid flex-1 grid-cols-3 gap-1">
        {fill.map((f, i) => (
          <span key={i} className="pay-seg">
            <span style={{ transform: `scaleX(${f})` }} />
          </span>
        ))}
      </div>
      <span className="text-xs whitespace-nowrap text-[var(--grey-300)]">{label}</span>
    </div>
  );
}

/**
 * The amount and the action on one row. The amount keeps its width (the full value in a tooltip);
 * the action fills the rest but never gets narrower than its label. When both cannot fit, the row
 * wraps: amount above, the action full width below. Nothing is ever clipped by the panel.
 */
function PayRow({ label, value, title, children }: { label: string; value: string; title?: string; children: React.ReactNode }) {
  return (
    <div className="pay-row">
      <div className="pay-amount">
        <span className="pay-amount-label">{label}</span>
        <span className="pay-amount-value tnum" title={title}>
          {value}
        </span>
      </div>
      {children}
    </div>
  );
}

function Busy({ label, value, title, text, icon = "spinner" }: { label: string; value: string; title?: string; text: string; icon?: "spinner" | "dot" }) {
  return (
    <PayRow label={label} value={value} title={title}>
      <div className="pay-busy payment-status">
        {icon === "spinner" ? <span className="spinner" aria-hidden /> : <span className="wallet-dot" aria-hidden />}
        <span>{text}</span>
      </div>
    </PayRow>
  );
}

/** The pay panel: one state at a time (idle, quoting, approve, confirming, paid, error). */
export function PaymentPanel({ state, canPay, payLabel, estimate, estimateExact, onPay, onRecheck, fulfil, onRetryFulfil }: Props) {
  const prep = "prep" in state ? state.prep : null;
  const amount = prep ? `${exactAmount(prep.pay.amount, prep.pay.decimals)} ${prep.pay.symbol}` : "";
  // Shown rounded to about six significant digits; the exact amount is the tooltip.
  const shortAmount = prep ? `${formatTokenAmount(prep.pay.amount)} ${prep.pay.symbol}` : "";

  return (
    <section className="payment-panel pay grain" aria-live="polite">
      {state.step === "idle" && (
        <PayRow label="You pay" value={estimate ? `≈ ${estimate}` : "–"} title={estimateExact ? `≈ ${estimateExact}` : undefined}>
          <button type="button" onClick={onPay} disabled={!canPay} className="pay-button btn btn-primary">
            {payLabel}
          </button>
        </PayRow>
      )}

      {state.step === "preparing" && (
        <>
          <Steps fill={[0.6, 0, 0]} label="Price" />
          <Busy label="You pay" value="–" text="Getting final price" />
        </>
      )}

      {state.step === "signing" && (
        <>
          <Steps fill={[1, 0.6, 0]} label="Approve" />
          {state.note && <p className="payment-note px-2 text-[13.5px] text-[var(--grey-200)]">{state.note}</p>}
          <Busy label="You pay" value={shortAmount} title={amount} text="Approve the payment in your wallet" icon="dot" />
        </>
      )}

      {state.step === "confirming" && (
        <>
          <Steps fill={[1, 1, 0.6]} label="Confirm" />
          <Busy label="You paid" value={shortAmount} title={amount} text="Confirming payment" />
        </>
      )}

      {state.step === "paid" && (
        <>
          <Steps fill={[1, 1, 1]} label="Done" />
          <div className="payment-received flex items-center gap-3">
            <span className="ml-1.5 grid h-[30px] w-[30px] flex-none place-items-center rounded-full bg-[var(--off-white)] text-[15px] font-bold text-[var(--ink)]">✓</span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-base font-semibold">Payment received</span>
              <span className="text-[12.5px] text-[var(--grey-300)]">
                You paid {amount} · your card is on its way
              </span>
              <SolscanLink signature={state.signature} />
            </span>
          </div>
          {fulfil.step === "error" ? (
            <div className="flex flex-col gap-2 px-2" role="alert">
              <p className="text-sm text-[var(--grey-200)]">{fulfil.message}</p>
              <button type="button" onClick={onRetryFulfil} className="btn btn-light">
                Try again
              </button>
            </div>
          ) : (
            <div className="pay-busy payment-status">
              <span className="spinner" aria-hidden />
              <span>Getting your card</span>
            </div>
          )}
        </>
      )}

      {state.step === "error" && (
        <div className="payment-error flex flex-col gap-3" role="alert">
          <div className="flex flex-col gap-1 px-2 pt-1.5">
            <span className="text-base font-semibold">
              {state.recheck ? "Your payment is not confirmed yet." : state.final ? "Your payment needs a check." : "Payment didn't go through."}
            </span>
            <span className="text-sm leading-[1.45] text-[var(--grey-200)]">{state.message}</span>
            {state.signature && <SolscanLink signature={state.signature} />}
          </div>
          {state.recheck ? (
            <button type="button" onClick={onRecheck} className="pay-button btn btn-light">
              Check payment again
            </button>
          ) : (
            !state.final && (
              <button type="button" onClick={onPay} disabled={!canPay} className="pay-button btn btn-primary">
                Try again
              </button>
            )
          )}
        </div>
      )}
    </section>
  );
}
