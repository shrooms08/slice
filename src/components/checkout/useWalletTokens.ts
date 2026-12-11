"use client";

import { useCallback, useEffect, useState } from "react";
import type { ApiError, WalletTokensResponse } from "@/lib/api-types";

type State =
  | { status: "loading" }
  | { status: "ready"; data: WalletTokensResponse }
  | { status: "error"; message: string };

/** Loads the wallet's priced tokens from /api/wallet-tokens. */
export function useWalletTokens(address: string) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/wallet-tokens?address=${encodeURIComponent(address)}`, { signal: controller.signal })
      .then(async (res) => {
        const body = (await res.json()) as WalletTokensResponse | ApiError;
        if ("error" in body) setState({ status: "error", message: body.error.message });
        else setState({ status: "ready", data: body });
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setState({ status: "error", message: e instanceof Error ? e.message : "Could not load your tokens." });
      });
    return () => controller.abort();
  }, [address, attempt]);

  const retry = useCallback(() => {
    setState({ status: "loading" });
    setAttempt((n) => n + 1);
  }, []);

  return { state, retry };
}
