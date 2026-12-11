"use client";

import { useCallback, useRef, useState } from "react";
import { type Connection, VersionedTransaction } from "@solana/web3.js";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import type { ApiError, PrepareResponse, VerifyResponse } from "@/lib/api-types";
import { base58Encode } from "@/lib/base58";

export type PaymentErrorKind = "rejected" | "expired" | "no_route" | "short" | "network" | "failed";

export type PaymentState =
  | { step: "idle" }
  | { step: "preparing" }
  | { step: "signing"; prep: PrepareResponse }
  | { step: "confirming"; prep: PrepareResponse; signature?: string }
  | { step: "paid"; prep: PrepareResponse; signature: string }
  | {
      step: "error";
      kind: PaymentErrorKind;
      message: string;
      signature?: string;
      /** A payment was sent but its outcome is unknown: the only action is to check again, never to pay again. */
      recheck?: { prep: PrepareResponse; signature: string };
      /** Money may have moved (paid late, or in the wrong mode): no retry, the user needs support. */
      final?: boolean;
    };

export type PayInput = { item: string; package: number; mint: string };

const VERIFY_ATTEMPTS = 8;
const VERIFY_DELAY_MS = 2_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const NETWORK_MESSAGE = "Network error. Check your connection and try again.";

class FlowError extends Error {
  constructor(
    readonly kind: PaymentErrorKind,
    message: string,
    readonly opts: { signature?: string; unknownOutcome?: boolean; final?: boolean } = {},
  ) {
    super(message);
  }
}

function errorState(e: unknown, prep: PrepareResponse | null, signature?: string): PaymentState {
  const err = e instanceof FlowError ? e : new FlowError("failed", e instanceof Error ? e.message : String(e));
  const sig = err.opts.signature ?? signature;
  return {
    step: "error",
    kind: err.kind,
    message: err.message,
    signature: sig,
    recheck: err.opts.unknownOutcome && prep && sig ? { prep, signature: sig } : undefined,
    final: err.opts.final,
  };
}

function base64ToBytes(b64: string): Uint8Array {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

function isUserRejection(e: unknown): boolean {
  const text = `${(e as Error)?.name ?? ""} ${(e as Error)?.message ?? ""}`;
  return /reject|denied|declin|cancel/i.test(text);
}

/** The RPC refused the transaction in preflight: it was never broadcast, so retrying is safe. */
function isPreflightRejection(e: unknown): boolean {
  const text = e instanceof Error ? e.message : String(e);
  return /simulation failed|preflight|insufficient|custom program error/i.test(text);
}

async function postJson<T>(url: string, body: unknown): Promise<T | ApiError> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return (await res.json()) as T | ApiError;
}

/**
 * Asks the server whether the payment arrived, retrying while the transaction is not visible.
 * "Not paid, try again" is only ever concluded once the blockhash has expired, because only then
 * can the transaction no longer land.
 */
async function verifyUntilKnown(connection: Connection, prep: PrepareResponse, signature: string): Promise<void> {
  const unknown = (message: string) => new FlowError("network", message, { signature, unknownOutcome: true });
  let result: VerifyResponse | null = null;
  for (let i = 0; i < VERIFY_ATTEMPTS; i++) {
    let body: VerifyResponse | ApiError;
    try {
      body = await postJson<VerifyResponse>("/api/pay/verify", { signature, reference: prep.reference });
    } catch {
      throw unknown("The payment was sent, but its status could not be checked. Check again in a moment.");
    }
    if ("error" in body) throw unknown(body.error.message);
    result = body;
    if (result.paid || result.reason !== "not_found") break;
    await sleep(VERIFY_DELAY_MS);
  }
  if (result?.paid) return;
  if (!result || result.reason === "not_found") {
    let expired = false;
    try {
      expired = (await connection.getBlockHeight("confirmed")) > prep.lastValidBlockHeight;
    } catch {}
    if (expired) {
      // The transaction can no longer land, and it was not found: nothing was paid.
      throw new FlowError("expired", "The payment did not land before its price expired. Nothing was paid. Try again.", { signature });
    }
    throw unknown("The payment was sent but is not confirmed yet. Check again in a moment.");
  }
  switch (result.reason) {
    case "payment_short":
      throw new FlowError("short", result.message, { signature });
    case "late_payment":
    case "wrong_mode":
      throw new FlowError("failed", result.message, { signature, final: true });
    case "quote_expired":
      throw new FlowError("expired", result.message, { signature });
    default:
      throw new FlowError("failed", result.message, { signature });
  }
}

/** Pay flow: prepare on the server, sign in the wallet, send, confirm, verify on the server. */
export function usePayment() {
  const { connection } = useConnection();
  const { publicKey, signTransaction, sendTransaction } = useWallet();
  const [state, setState] = useState<PaymentState>({ step: "idle" });
  const running = useRef(false);

  const pay = useCallback(
    async (input: PayInput) => {
      if (!publicKey || running.current) return;
      running.current = true;
      let prep: PrepareResponse | null = null;
      let signature: string | undefined;
      try {
        // 1. Getting final price
        setState({ step: "preparing" });
        let prepared: PrepareResponse | ApiError;
        try {
          prepared = await postJson<PrepareResponse>("/api/pay/prepare", { ...input, payer: publicKey.toBase58() });
        } catch {
          throw new FlowError("network", NETWORK_MESSAGE);
        }
        if ("error" in prepared) {
          throw new FlowError(prepared.error.code === "no_route" ? "no_route" : "failed", prepared.error.message);
        }
        prep = prepared;

        // 2. "You pay X TOKEN" and the wallet prompt
        setState({ step: "signing", prep });
        const tx = VersionedTransaction.deserialize(base64ToBytes(prep.transaction));
        const expired = () => Date.now() > Date.parse(prep!.expiresAt);

        if (signTransaction) {
          let signed: VersionedTransaction;
          try {
            signed = await signTransaction(tx);
          } catch (e) {
            if (isUserRejection(e)) throw new FlowError("rejected", "You declined the payment in your wallet. Nothing was sent.");
            throw new FlowError("failed", `Your wallet could not sign: ${e instanceof Error ? e.message : String(e)}`);
          }
          // Never send a payment whose price has expired.
          if (expired()) throw new FlowError("expired", "The price expired before you signed. Nothing was sent. Get a new price and try again.");
          // The signature is known before sending, so any send error can be checked instead of guessed.
          signature = base58Encode(signed.signatures[0]);
          setState({ step: "confirming", prep, signature });
          try {
            await connection.sendRawTransaction(signed.serialize(), { maxRetries: 3 });
          } catch (e) {
            if (isPreflightRejection(e)) {
              throw new FlowError("failed", `The payment was not sent: ${e instanceof Error ? e.message : String(e)}`);
            }
            // Ambiguous (for example a timeout after broadcasting): fall through and check the chain.
          }
        } else {
          // Wallets without sign-only support sign and send in one step.
          if (expired()) throw new FlowError("expired", "The price expired. Nothing was sent. Get a new price and try again.");
          try {
            signature = await sendTransaction(tx, connection, { maxRetries: 3 });
          } catch (e) {
            if (isUserRejection(e)) throw new FlowError("rejected", "You declined the payment in your wallet. Nothing was sent.");
            if (isPreflightRejection(e)) {
              throw new FlowError("failed", `The payment was not sent: ${e instanceof Error ? e.message : String(e)}`);
            }
            throw new FlowError(
              "network",
              "Your wallet reported an error, and the payment may have been sent. Check your wallet's activity before trying again.",
            );
          }
          setState({ step: "confirming", prep, signature });
        }

        // 3. Confirming payment. Whatever confirmation says, the verify step reads the chain.
        try {
          const confirmation = await connection.confirmTransaction(
            { signature, blockhash: prep.blockhash, lastValidBlockHeight: prep.lastValidBlockHeight },
            "confirmed",
          );
          if (confirmation.value.err) {
            throw new FlowError("failed", "The payment failed onchain. Nothing was paid except the network fee.", { signature });
          }
        } catch (e) {
          if (e instanceof FlowError) throw e;
          // Expiry or network trouble while confirming: verify below decides what happened.
        }

        await verifyUntilKnown(connection, prep, signature);
        setState({ step: "paid", prep, signature });
      } catch (e) {
        setState(errorState(e, prep, signature));
      } finally {
        running.current = false;
      }
    },
    [connection, publicKey, sendTransaction, signTransaction],
  );

  /** Re-checks a payment that was sent but whose outcome was unknown. Never sends anything. */
  const recheck = useCallback(async () => {
    if (state.step !== "error" || !state.recheck || running.current) return;
    const { prep, signature } = state.recheck;
    running.current = true;
    try {
      setState({ step: "confirming", prep, signature });
      await verifyUntilKnown(connection, prep, signature);
      setState({ step: "paid", prep, signature });
    } catch (e) {
      setState(errorState(e, prep, signature));
    } finally {
      running.current = false;
    }
  }, [connection, state]);

  /** Back to idle, unless a sent payment is still unresolved or needs support. */
  const reset = useCallback(() => {
    setState((s) => (s.step === "error" && (s.recheck || s.final) ? s : { step: "idle" }));
  }, []);

  return { state, pay, recheck, reset };
}

/** True while the user must not start another payment. */
export function isPaymentLocked(state: PaymentState): boolean {
  if (state.step === "error") return Boolean(state.recheck || state.final);
  return state.step !== "idle";
}
