"use client";

import { use } from "react";
import { browser } from "react-dom";
import { ConnectWalletButton } from "./ConnectWalletButton";

// Wallet state lives in the browser (extensions, localStorage), so skip server rendering.
export function HeaderWallet() {
  use(browser("Wallet connection state only exists in the browser."));
  return <ConnectWalletButton />;
}
