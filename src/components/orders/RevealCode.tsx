"use client";

import { useEffect, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import type { ApiError } from "@/lib/api-types";
import type { Redemption } from "@/lib/orders/types";
import { revealMessage } from "@/lib/orders/reveal-message";
import { ConnectWalletButton } from "@/components/wallet/ConnectWalletButton";
import { Dock } from "@/components/ui/Dock";

type State = { step: "hidden" } | { step: "signing" } | { step: "shown"; redemption: Redemption } | { step: "error"; message: string };

function bytesToBase64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

/** The masked code: five groups of five, as on the card. */
function Dots() {
  return (
    <div className="code-dots" aria-label="Code hidden">
      •••••-•••••-•••••-•••••-•••••
    </div>
  );
}

/**
 * Reveals the card (code, PIN, link, instructions) after the paying wallet signs a free message.
 * Nothing sensitive is in the order page until then, and nothing is cached.
 * On phones the one action (Reveal code, then Copy code) sits in the bottom dock.
 */
export function RevealCode({ orderId, payer }: { orderId: string; payer: string }) {
  const { publicKey, signMessage } = useWallet();
  const [state, setState] = useState<State>({ step: "hidden" });
  const [copied, setCopied] = useState(false);
  const wallet = publicKey?.toBase58() ?? null;

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);

  if (!wallet) {
    return (
      <>
        <Dots />
        <p className="code-note">Connect the wallet that paid for this card to reveal its code.</p>
        <div className="mt-4">
          <ConnectWalletButton variant="ink" />
        </div>
      </>
    );
  }
  if (wallet !== payer) {
    return (
      <>
        <Dots />
        <p className="code-note">This card was paid with a different wallet. Connect that wallet to reveal its code.</p>
      </>
    );
  }

  if (state.step === "shown") {
    const r = state.redemption;
    const copyText = r.code ?? r.pin;
    const copy = async () => {
      if (!copyText) return;
      try {
        await navigator.clipboard.writeText(copyText);
        setCopied(true);
      } catch {}
    };
    const copyLabel = copied ? "Copied" : "Copy code";
    return (
      <div className="redemption">
        {r.code && (
          <div className="code-row">
            <span className="gift-code select-all">{r.code}</span>
            <button type="button" className="btn btn-outline btn-sm desktop-only" onClick={copy} aria-live="polite">
              {copyLabel}
            </button>
          </div>
        )}
        {r.pin && (
          <p className="code-extra">
            PIN: <span className="select-all font-medium">{r.pin}</span>
          </p>
        )}
        {r.link && /^https?:\/\//i.test(r.link) && (
          <p className="code-extra">
            <a href={r.link} target="_blank" rel="noopener noreferrer" className="link-under">
              Open your card ↗
            </a>
          </p>
        )}
        {r.instructions && (
          <div className="instructions">
            <h3>How to redeem</h3>
            <p>{r.instructions}</p>
          </div>
        )}
        {copyText && (
          <Dock>
            <button type="button" className="btn btn-light flex-1" onClick={copy} aria-live="polite">
              {copyLabel}
            </button>
          </Dock>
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
  const signing = state.step === "signing";
  const label = signing ? "Sign in your wallet..." : "Reveal code";

  return (
    <>
      <Dots />
      <button type="button" onClick={reveal} disabled={signing} className="btn btn-primary mt-[18px] desktop-only">
        {label}
      </button>
      <p className="code-note">Your wallet signs a free message to prove it paid. No funds move. The code and redemption instructions appear here.</p>
      {state.step === "error" && (
        <p role="alert" className="code-error">
          {state.message}
        </p>
      )}
      <Dock>
        <button type="button" onClick={reveal} disabled={signing} className="btn btn-primary flex-1">
          {label}
        </button>
      </Dock>
    </>
  );
}
