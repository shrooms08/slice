"use client";

import { useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import type { ApiError } from "@/lib/api-types";
import type { Redemption } from "@/lib/orders/types";
import { revealMessage } from "@/lib/orders/reveal-message";
import { ConnectWalletButton } from "@/components/wallet/ConnectWalletButton";

type State = { step: "hidden" } | { step: "signing" } | { step: "shown"; redemption: Redemption } | { step: "error"; message: string };

function bytesToBase64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

/**
 * Reveals the card (code, PIN, link, instructions) after the paying wallet signs a free message.
 * Nothing sensitive is in the order page until then, and nothing is cached.
 */
export function RevealCode({ orderId, payer }: { orderId: string; payer: string }) {
  const { publicKey, signMessage } = useWallet();
  const [state, setState] = useState<State>({ step: "hidden" });
  const wallet = publicKey?.toBase58() ?? null;

  if (!wallet) {
    return (
      <div className="flex flex-col items-start gap-2">
        <p>Connect the wallet that paid for this card to reveal its code.</p>
        <ConnectWalletButton />
      </div>
    );
  }
  if (wallet !== payer) {
    return <p>This card was paid with a different wallet. Connect that wallet to reveal its code.</p>;
  }
  if (state.step === "shown") {
    const r = state.redemption;
    return (
      <div className="redemption flex flex-col gap-2">
        {r.code && (
          <p className="gift-code">
            Code: <span className="font-mono select-all">{r.code}</span>
          </p>
        )}
        {r.pin && (
          <p>
            PIN: <span className="font-mono select-all">{r.pin}</span>
          </p>
        )}
        {r.link && /^https?:\/\//i.test(r.link) && (
          <p>
            <a href={r.link} target="_blank" rel="noopener noreferrer" className="underline">
              Open your card
            </a>
          </p>
        )}
        {r.instructions && (
          <div className="instructions flex flex-col gap-1">
            <h3 className="font-semibold">How to redeem</h3>
            <p className="whitespace-pre-line text-sm">{r.instructions}</p>
          </div>
        )}
      </div>
    );
  }

  const reveal = async () => {
    if (!signMessage) {
      setState({ step: "error", message: "This wallet cannot sign messages. Use Phantom, Solflare or Backpack." });
      return;
    }
    setState({ step: "signing" });
    try {
      const issuedAt = new Date().toISOString();
      const signature = await signMessage(new TextEncoder().encode(revealMessage(orderId, wallet, issuedAt)));
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/reveal`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ wallet, issuedAt, signature: bytesToBase64(signature) }),
      });
      const body = (await res.json()) as Redemption | ApiError;
      if ("error" in body) setState({ step: "error", message: body.error.message });
      else setState({ step: "shown", redemption: body });
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      setState({ step: "error", message: /reject|denied|declin|cancel/i.test(text) ? "You declined to sign. The code stays hidden." : text });
    }
  };

  return (
    <div className="flex flex-col items-start gap-2">
      <button type="button" onClick={reveal} disabled={state.step === "signing"} className="rounded-md border border-foreground px-4 py-2 disabled:opacity-50">
        {state.step === "signing" ? "Sign in your wallet..." : "Reveal code"}
      </button>
      <p className="text-xs text-foreground/60">
        Your wallet signs a free message to prove it paid. No funds move. The code and redemption instructions appear here.
      </p>
      {state.step === "error" && <p role="alert">{state.message}</p>}
    </div>
  );
}
