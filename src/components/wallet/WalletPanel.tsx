"use client";

import { use } from "react";
import { browser } from "react-dom";
import { ConnectWalletButton } from "./ConnectWalletButton";
import { WalletSummary } from "./WalletSummary";

// Wallet state lives in the browser (extensions, localStorage), so skip server rendering.
export function WalletPanel() {
  use(browser("Wallet connection state only exists in the browser."));
  return (
    <div className="wallet-panel flex flex-col items-center gap-4">
      <ConnectWalletButton />
      <WalletSummary />
    </div>
  );
}
