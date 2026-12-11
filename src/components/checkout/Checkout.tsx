"use client";

import { use, useState } from "react";
import { browser } from "react-dom";
import { useWallet } from "@solana/wallet-adapter-react";
import type { CatalogueItem } from "@/lib/catalogue";
import { cashbackValue } from "@/lib/pricing";
import { formatMoney } from "@/lib/format";
import { ConnectWalletButton } from "@/components/wallet/ConnectWalletButton";
import { PackagePicker } from "./PackagePicker";
import { PayWithList } from "./PayWithList";

export function Checkout({ item }: { item: CatalogueItem }) {
  // Wallet state lives in the browser, so this part renders on the client only.
  use(browser("Wallet connection state only exists in the browser."));
  const { publicKey } = useWallet();
  const [packageValue, setPackageValue] = useState(item.bitrefill.packages[0]);
  const { currency } = item.bitrefill;

  return (
    <div className="flex flex-col gap-6">
      <PackagePicker
        packages={item.bitrefill.packages}
        currency={currency}
        value={packageValue}
        onChange={setPackageValue}
      />

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Pay with</h2>
        {publicKey ? (
          <PayWithList key={publicKey.toBase58()} address={publicKey.toBase58()} packageValue={packageValue} currency={currency} />
        ) : (
          <div className="connect-prompt flex flex-col items-start gap-3 rounded-lg border border-foreground/15 p-4">
            <p>Connect a wallet to see which of your tokens can pay for this card.</p>
            <ConnectWalletButton />
          </div>
        )}
      </section>

      <p className="cashback-line">
        You get back {formatMoney(cashbackValue(packageValue), currency, { cents: true })} of {item.stock.company} stock
      </p>

      <button type="button" disabled className="pay-button rounded-md border border-foreground/30 px-4 py-3 opacity-50">
        Payment arrives next
      </button>
    </div>
  );
}
