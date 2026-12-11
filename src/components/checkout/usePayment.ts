"use client";

import { useCallback, useRef, useState } from "react";
import { VersionedTransaction } from "@solana/web3.js";
import { useWallet } from "@solana/wallet-adapter-react";
import type { ApiError, PrepareResponse, VerifyResponse } from "@/lib/api-types";
import { base58Encode } from "@/lib/base58";

export type PaymentErrorKind = "rejected" | "expired" | "no_route" | "short" | "network" | "failed";

export type PaymentState =
  | { step: "idle" }
  | { step: "preparing" }
  | { step: "signing"; prep: PrepareResponse; note?: string }
  | { step: "confirming"; prep: PrepareResponse; signature?: string }
  | { step: "paid"; prep: PrepareResponse; signature: string }
  | {
      step: "error";
      kind: PaymentErrorKind;
      message: string;
      signature?: string;
      /** A payment was sent but its outcome is unknown: the only action is to check again, never to pay again. */
      recheck?: { prep: PrepareResponse; signature: string };
      /** Money may have moved in the wrong mode: no retry, the user needs support. */
      final?: boolean;
    };

export type PayInput = { item: string; package: number; mint: string };

/**
 * A prepared transaction older than this is prepared again before the wallet is asked to sign.
 * A blockhash lives only about 32 seconds (148 blocks at ~220 ms), so freshness matters.
 */
const PREPARED_MAX_AGE_MS = 10_000;
/** How many times a transaction that went stale during approval is prepared again. */
const MAX_REFRESHES = 2;
/** Rebroadcast interval while waiting for confirmation. */
const REBROADCAST_MS = 2_000;
/** Safety stop for the broadcast loop if the server cannot be reached (a blockhash lives ~60-90 s). */
const BROADCAST_LOOP_MAX_MS = 150_000;
const VERIFY_ATTEMPTS = 15;
const VERIFY_DELAY_MS = 2_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const NETWORK_MESSAGE = "Network error. Check your connection and try again.";

type SendResult = {
  signature: string;
  status: "pending" | "confirmed" | "finalized" | "failed" | "expired";
  blockHeight: number;
  lastValidBlockHeight: number;
};

class FlowError extends Error {
  constructor(
    readonly kind: PaymentErrorKind,
    message: string,
    readonly opts: { signature?: string; unknownOutcome?: boolean; final?: boolean } = {},
  ) {
    super(message);
  }
}

/** The signed transaction's blockhash is too close to expiry to send: prepare a fresh one. */
class StaleError extends Error {}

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

function bytesToBase64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function isUserRejection(e: unknown): boolean {
  const text = `${(e as Error)?.name ?? ""} ${(e as Error)?.message ?? ""}`;
  return /reject|denied|declin|cancel/i.test(text);
}

async function postJson<T>(url: string, body: unknown): Promise<T | ApiError> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return (await res.json()) as T | ApiError;
}

async function prepare(input: PayInput, payer: string): Promise<{ prep: PrepareResponse; preparedAt: number }> {
  let prepared: PrepareResponse | ApiError;
  try {
    prepared = await postJson<PrepareResponse>("/api/pay/prepare", { ...input, payer });
  } catch {
    throw new FlowError("network", NETWORK_MESSAGE);
  }
  if ("error" in prepared) {
    throw new FlowError(prepared.error.code === "no_route" ? "no_route" : "failed", prepared.error.message);
  }
  return { prep: prepared, preparedAt: Date.now() };
}

/**
 * Sends the signed transaction through our server (which uses the configured RPC), then
 * rebroadcasts it every 2 seconds until it is confirmed or its blockhash has expired.
 */
async function broadcastUntilSettled(prep: PrepareResponse, signedBase64: string): Promise<void> {
  // First send: preflight on. A refusal here means nothing was sent.
  let first: SendResult | ApiError | null = null;
  try {
    first = await postJson<SendResult>("/api/pay/send", { transaction: signedBase64, reference: prep.reference, rebroadcast: false });
  } catch {
    // Unknown whether it reached the server: rebroadcasting below covers both cases.
  }
  if (first && "error" in first) {
    const { code, message } = first.error;
    if (code === "stale_blockhash") throw new StaleError();
    if (code === "quote_expired") throw new FlowError("expired", message);
    if (code === "send_rejected" || code === "transaction_mismatch" || code === "invalid_transaction") {
      throw new FlowError("failed", message);
    }
  } else if (first && first.status !== "pending") {
    return;
  }

  const started = Date.now();
  while (Date.now() - started < BROADCAST_LOOP_MAX_MS) {
    await sleep(REBROADCAST_MS);
    let res: SendResult | ApiError;
    try {
      res = await postJson<SendResult>("/api/pay/send", { transaction: signedBase64, reference: prep.reference, rebroadcast: true });
    } catch {
      continue; // Network hiccup: keep trying until the blockhash expires.
    }
    if ("error" in res) continue;
    if (res.status !== "pending") return; // confirmed, finalized, failed, or expired: verify decides.
  }
}

/**
 * Asks the server whether the payment arrived. "Nothing was paid" comes only from the server's
 * never_landed verdict: the last valid block height had passed and the signature is absent.
 */
async function verifyUntilKnown(prep: PrepareResponse, signature: string): Promise<void> {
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
    throw unknown("The payment was sent but is not confirmed yet. Check again in a moment.");
  }
  switch (result.reason) {
    case "never_landed":
      throw new FlowError("expired", "The payment did not land before its price expired. Nothing was paid. Try again.", { signature });
    case "payment_short":
      throw new FlowError("short", result.message, { signature });
    case "wrong_mode":
      throw new FlowError("failed", result.message, { signature, final: true });
    default:
      throw new FlowError("failed", result.message, { signature });
  }
}

/** Pay flow: prepare, the wallet signs, our server broadcasts and rebroadcasts, the server verifies. */
export function usePayment() {
  const { publicKey, signTransaction } = useWallet();
  const [state, setState] = useState<PaymentState>({ step: "idle" });
  const running = useRef(false);

  const pay = useCallback(
    async (input: PayInput) => {
      if (!publicKey || running.current) return;
      running.current = true;
      let prep: PrepareResponse | null = null;
      let signature: string | undefined;
      try {
        if (!signTransaction) {
          throw new FlowError(
            "failed",
            "This wallet cannot sign without sending. Use a wallet that can, such as Phantom, Solflare or Backpack.",
          );
        }
        // 1. Getting final price
        setState({ step: "preparing" });
        let note: string | undefined;
        for (let refresh = 0; ; refresh++) {
          let prepared = await prepare(input, publicKey.toBase58());
          // The blockhash must be as fresh as possible when the user signs: prepare again if old.
          if (Date.now() - prepared.preparedAt > PREPARED_MAX_AGE_MS) prepared = await prepare(input, publicKey.toBase58());
          prep = prepared.prep;

          // 2. "You pay X TOKEN" and the wallet prompt. The wallet only signs.
          setState({ step: "signing", prep, note });
          const tx = VersionedTransaction.deserialize(base64ToBytes(prep.transaction));
          let signed: VersionedTransaction;
          try {
            signed = await signTransaction(tx);
          } catch (e) {
            if (isUserRejection(e)) throw new FlowError("rejected", "You declined the payment in your wallet. Nothing was sent.");
            throw new FlowError("failed", `Your wallet could not sign: ${e instanceof Error ? e.message : String(e)}`);
          }
          // The 60 second quote window limits when a payment may be sent.
          if (Date.now() > Date.parse(prep.expiresAt)) {
            throw new FlowError("expired", "The price expired before you signed. Nothing was sent. Get a new price and try again.");
          }

          // 3. Confirming payment: our server broadcasts, rebroadcasts, then verifies on chain.
          signature = base58Encode(signed.signatures[0]);
          setState({ step: "confirming", prep, signature });
          try {
            await broadcastUntilSettled(prep, bytesToBase64(signed.serialize()));
            break;
          } catch (e) {
            // Approval took too long for this blockhash: nothing was sent, so prepare a fresh one.
            if (!(e instanceof StaleError)) throw e;
            if (refresh >= MAX_REFRESHES) {
              throw new FlowError("expired", "The approval took too long for the payment to land. Nothing was sent. Try again.");
            }
            signature = undefined;
            note = "The network moved on while you approved, so the price was refreshed. Nothing was sent. Approve the new payment in your wallet.";
            setState({ step: "preparing" });
          }
        }
        await verifyUntilKnown(prep!, signature!);
        setState({ step: "paid", prep: prep!, signature: signature! });
      } catch (e) {
        setState(errorState(e, prep, signature));
      } finally {
        running.current = false;
      }
    },
    [publicKey, signTransaction],
  );

  /** Re-checks a payment that was sent but whose outcome was unknown. Never sends a new payment. */
  const recheck = useCallback(async () => {
    if (state.step !== "error" || !state.recheck || running.current) return;
    const { prep, signature } = state.recheck;
    running.current = true;
    try {
      setState({ step: "confirming", prep, signature });
      await verifyUntilKnown(prep, signature);
      setState({ step: "paid", prep, signature });
    } catch (e) {
      setState(errorState(e, prep, signature));
    } finally {
      running.current = false;
    }
  }, [state]);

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
