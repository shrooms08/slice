"use client";

import { useWalletModal } from "@solana/wallet-adapter-react-ui";

/** Opens the wallet picker. Styled as a house button (light on dark panels, ink on paper). */
export function ConnectWalletButton({ variant = "light", label = "Connect wallet" }: { variant?: "light" | "ink" | "primary"; label?: string }) {
  const { setVisible } = useWalletModal();
  return (
    <button type="button" className={`btn btn-${variant}`} onClick={() => setVisible(true)}>
      {label}
    </button>
  );
}
