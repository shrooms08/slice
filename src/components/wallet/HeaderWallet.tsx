"use client";

import { use, useEffect, useRef, useState } from "react";
import { browser } from "react-dom";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";

// Wallet state lives in the browser (extensions, localStorage), so skip server rendering.
export function HeaderWallet() {
  use(browser("Wallet connection state only exists in the browser."));
  const { publicKey, disconnect } = useWallet();
  const { setVisible } = useWalletModal();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  if (!publicKey) {
    return (
      <button type="button" className="wallet-connect" onClick={() => setVisible(true)}>
        <span className="phone-only">Connect</span>
        <span className="desktop-only">Connect wallet</span>
      </button>
    );
  }
  const address = publicKey.toBase58();
  return (
    <div ref={ref} className="relative">
      <button type="button" className="wallet-pill" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} title={address}>
        <span className="wallet-dot" aria-hidden />
        <span className="phone-only">{address.slice(0, 4)}…</span>
        <span className="desktop-only">
          {address.slice(0, 4)}…{address.slice(-4)}
        </span>
      </button>
      {open && (
        <div role="menu" className="wallet-menu">
          <button
            type="button"
            role="menuitem"
            onClick={async () => {
              await navigator.clipboard?.writeText(address);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? "Copied" : "Copy address"}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              setVisible(true);
            }}
          >
            Change wallet
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              void disconnect();
            }}
          >
            Disconnect
          </button>
        </div>
      )}
    </div>
  );
}
