"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { ApiError } from "@/lib/api-types";

/**
 * Paid payments waiting for their order, keyed by signature, so a closed tab, a failed request or
 * a second payment can never make one be forgotten. An entry is removed only when its order
 * exists or the server refuses it for good.
 */
const PENDING_KEY = "slice:pending-fulfil:v2";
const FINALIZE_WAIT_MS = 3_000;
const MAX_ATTEMPTS = 40; // about 2 minutes per payment per visit

type Pending = { signature: string; reference: string };

function readAll(): Record<string, Pending> {
  try {
    const raw = localStorage.getItem(PENDING_KEY);
    return raw ? (JSON.parse(raw) as Record<string, Pending>) : {};
  } catch {
    return {};
  }
}

function writeAll(all: Record<string, Pending>) {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify(all));
  } catch {}
}

export function rememberPendingFulfil(p: Pending) {
  writeAll({ ...readAll(), [p.signature]: p });
}

function forget(signature: string) {
  const all = readAll();
  delete all[signature];
  writeAll(all);
}

export type FulfilState = { step: "idle" | "working" } | { step: "error"; message: string };

type Outcome = { kind: "ordered"; orderId: string } | { kind: "refused"; message: string } | { kind: "retry"; message: string };

async function fulfilOnce(p: Pending): Promise<Outcome> {
  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    let res: Response;
    try {
      res = await fetch("/api/order/fulfil", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(p) });
    } catch {
      await new Promise((r) => setTimeout(r, FINALIZE_WAIT_MS));
      continue;
    }
    if (res.status === 202) {
      await new Promise((r) => setTimeout(r, FINALIZE_WAIT_MS));
      continue;
    }
    if (res.status === 429) {
      // Rate limited: wait as told, then keep going. The payment is safe meanwhile.
      const wait = Math.min(Number(res.headers.get("Retry-After")) || 10, 60);
      await new Promise((r) => setTimeout(r, wait * 1000));
      continue;
    }
    let body: { orderId: string } | ApiError | null = null;
    try {
      body = (await res.json()) as { orderId: string } | ApiError;
    } catch {}
    if (res.ok && body && "orderId" in body) return { kind: "ordered", orderId: body.orderId };
    const message = body && "error" in body ? body.error.message : "The server could not create your order.";
    // 400/409: this payment can never become an order (invalid, or not paid). Anything else: retry later.
    if (res.status === 400 || res.status === 409) return { kind: "refused", message };
    return { kind: "retry", message: `${message} Your payment is safe: try again in a moment.` };
  }
  return { kind: "retry", message: "Your payment is taking long to finalize. Try again in a minute: you will not be charged twice." };
}

/** Turns received payments into orders, one at a time, then opens /orders/<id>. */
export function useFulfil() {
  const router = useRouter();
  const [state, setState] = useState<FulfilState>({ step: "idle" });
  const running = useRef(false);

  const drain = useCallback(async () => {
    if (running.current) return; // the running drain will pick up anything remembered meanwhile
    running.current = true;
    setState({ step: "working" });
    let lastError: string | null = null;
    try {
      const done = new Set<string>();
      for (;;) {
        const next = Object.values(readAll()).find((p) => !done.has(p.signature));
        if (!next) break;
        done.add(next.signature);
        const outcome = await fulfilOnce(next);
        if (outcome.kind === "ordered") {
          forget(next.signature);
          router.push(`/orders/${outcome.orderId}`);
          return;
        }
        if (outcome.kind === "refused") forget(next.signature);
        lastError = outcome.message;
      }
      setState(lastError ? { step: "error", message: lastError } : { step: "idle" });
    } finally {
      running.current = false;
    }
  }, [router]);

  /** Remembers the payment first, so it survives anything that happens next, then processes it. */
  const fulfil = useCallback(
    async (p: Pending) => {
      rememberPendingFulfil(p);
      await drain();
    },
    [drain],
  );

  // Payments whose order was never created (for example the tab closed): pick them up again.
  useEffect(() => {
    if (Object.keys(readAll()).length) void drain();
  }, [drain]);

  return { state, fulfil };
}
