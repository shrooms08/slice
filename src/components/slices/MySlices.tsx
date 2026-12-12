"use client";

import { use, useEffect, useState } from "react";
import { browser } from "react-dom";
import { useWallet } from "@solana/wallet-adapter-react";
import type { ApiError, SlicesResponse } from "@/lib/api-types";
import { ConnectWalletButton } from "@/components/wallet/ConnectWalletButton";
import { SlicesView } from "./SlicesView";

type State = { status: "loading" } | { status: "ready"; data: SlicesResponse } | { status: "error"; message: string };

/** The connected wallet's slices. Wallet state lives in the browser. */
export function MySlices() {
  use(browser("Wallet connection state only exists in the browser."));
  const { publicKey } = useWallet();
  const address = publicKey?.toBase58() ?? null;
  if (!address) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-lg border border-foreground/15 p-4">
        <p>Connect your wallet to see your slices.</p>
        <ConnectWalletButton />
      </div>
    );
  }
  return <WalletSlices key={address} address={address} />;
}

function WalletSlices({ address }: { address: string }) {
  const [state, setState] = useState<State>({ status: "loading" });
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/slices?address=${encodeURIComponent(address)}`, { signal: controller.signal })
      .then(async (res) => {
        const body = (await res.json()) as SlicesResponse | ApiError;
        setState("error" in body ? { status: "error", message: body.error.message } : { status: "ready", data: body });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: "error", message: "Could not load your slices. Try again." });
      });
    return () => controller.abort();
  }, [address]);

  if (state.status === "loading") return <p className="text-foreground/60">Loading your slices...</p>;
  if (state.status === "error") return <p role="alert">{state.message}</p>;
  return <SlicesView holdings={state.data.holdings} orders={state.data.orders} />;
}
