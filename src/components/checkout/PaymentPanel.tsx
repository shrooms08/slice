"use client";

import { solscanTxUrl } from "@/lib/payment";
import type { FulfilState } from "./useFulfil";
import type { PaymentState } from "./usePayment";

type Props = {
  state: PaymentState;
  canPay: boolean;
  payLabel: string;
  onPay: () => void;
  onRecheck: () => void;
  fulfil: FulfilState;
  onRetryFulfil: () => void;
};

function exactAmount(amount: number, decimals: number): string {
  return amount.toLocaleString("en-US", { maximumFractionDigits: Math.min(Math.max(decimals, 2), 12) });
}

function SolscanLink({ signature }: { signature: string }) {
  return (
    <a href={solscanTxUrl(signature)} target="_blank" rel="noopener" className="underline">
      View the transaction on Solscan
    </a>
  );
}

/** The Pay button and the payment's progress. Plain text states, one at a time. */
export function PaymentPanel({ state, canPay, payLabel, onPay, onRecheck, fulfil, onRetryFulfil }: Props) {
  const busy = state.step === "preparing" || state.step === "signing" || state.step === "confirming";
  const prep = "prep" in state ? state.prep : null;

  return (
    <section className="payment-panel flex flex-col gap-3" aria-live="polite">
      {prep && state.step !== "paid" && (
        <p className="pay-confirmation font-semibold">
          You pay {exactAmount(prep.pay.amount, prep.pay.decimals)} {prep.pay.symbol}
        </p>
      )}

      {state.step === "preparing" && <p className="payment-status">Getting final price</p>}
      {state.step === "signing" && state.note && <p className="payment-note">{state.note}</p>}
      {state.step === "signing" && <p className="payment-status">Approve the payment in your wallet</p>}
      {state.step === "confirming" && <p className="payment-status">Confirming payment</p>}

      {state.step === "paid" && (
        <div className="payment-received flex flex-col gap-1">
          <p className="font-semibold">Payment received</p>
          <p>
            You paid {exactAmount(state.prep.pay.amount, state.prep.pay.decimals)} {state.prep.pay.symbol}.{" "}
            <SolscanLink signature={state.signature} />
          </p>
          {fulfil.step === "error" ? (
            <div className="flex flex-col items-start gap-1" role="alert">
              <p>{fulfil.message}</p>
              <button type="button" onClick={onRetryFulfil} className="underline">
                Try again
              </button>
            </div>
          ) : (
            <p className="payment-status">Getting your card</p>
          )}
        </div>
      )}

      {state.step === "error" && (
        <div className="payment-error flex flex-col items-start gap-1" role="alert">
          <p>{state.message}</p>
          {state.signature && <SolscanLink signature={state.signature} />}
        </div>
      )}

      {state.step !== "paid" &&
        !(state.step === "error" && state.final) &&
        (state.step === "error" && state.recheck ? (
          <button type="button" onClick={onRecheck} className="pay-button rounded-md border border-foreground px-4 py-3">
            Check payment again
          </button>
        ) : (
          <button
            type="button"
            onClick={onPay}
            disabled={!canPay || busy}
            className="pay-button rounded-md border border-foreground px-4 py-3 disabled:border-foreground/30 disabled:opacity-50"
          >
            {busy ? "Paying..." : state.step === "error" ? "Try again" : payLabel}
          </button>
        ))}
    </section>
  );
}
