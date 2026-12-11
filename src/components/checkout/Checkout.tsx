"use client";

import { use, useEffect, useState, type ReactNode } from "react";
import { browser } from "react-dom";
import { useWallet } from "@solana/wallet-adapter-react";
import type { CatalogueItem } from "@/lib/catalogue";
import { cashbackValue } from "@/lib/pricing";
import { formatMoney } from "@/lib/format";
import { ConnectWalletButton } from "@/components/wallet/ConnectWalletButton";
import { PackagePicker } from "./PackagePicker";
import { PayWithList } from "./PayWithList";
import { PaymentPanel } from "./PaymentPanel";
import { buildRows, type Charge } from "./rows";
import { useFulfil } from "./useFulfil";
import { isPaymentLocked, usePayment } from "./usePayment";
import { useWalletTokens } from "./useWalletTokens";

type Props = {
  item: CatalogueItem;
  /** Set in TEST_MODE: every card is charged this much in USD. */
  testPriceUsd: number | null;
};

export function Checkout({ item, testPriceUsd }: Props) {
  // Wallet state lives in the browser, so this part renders on the client only.
  use(browser("Wallet connection state only exists in the browser."));
  const { publicKey } = useWallet();
  const [packageValue, setPackageValue] = useState(item.bitrefill.packages[0]);
  const { currency } = item.bitrefill;
  const charge: Charge = testPriceUsd != null ? { value: testPriceUsd, currency: "USD" } : { value: packageValue, currency };
  const payment = usePayment();
  const locked = isPaymentLocked(payment.state);
  const order = useFulfil();
  const paid = payment.state.step === "paid" ? payment.state : null;
  const { fulfil } = order;
  // Payment received: create the order and move to its page.
  useEffect(() => {
    if (paid) void fulfil({ signature: paid.signature, reference: paid.prep.reference });
  }, [paid, fulfil]);

  return (
    <div className="flex flex-col gap-6">
      <PackagePicker
        packages={item.bitrefill.packages}
        currency={currency}
        value={packageValue}
        onChange={(value) => {
          setPackageValue(value);
          if (payment.state.step === "error") payment.reset();
        }}
        disabled={locked}
      />

      {!paid && order.state.step === "working" && (
        <p className="resume-order">Getting your card for your earlier payment...</p>
      )}
      {!paid && order.state.step === "error" && (
        <p className="resume-order" role="alert">
          {order.state.message}
        </p>
      )}

      <div className="price-summary flex flex-col gap-1">
        <p>List price: {formatMoney(packageValue, currency, { cents: true })}</p>
        {testPriceUsd != null && (
          <p className="test-price font-semibold">Test price: {formatMoney(testPriceUsd, "USD", { cents: true })}</p>
        )}
      </div>

      {publicKey ? (
        <ConnectedCheckout
          key={publicKey.toBase58()}
          address={publicKey.toBase58()}
          item={item}
          packageValue={packageValue}
          charge={charge}
          payment={payment}
          fulfil={order.state}
          onRetryFulfil={() => paid && fulfil({ signature: paid.signature, reference: paid.prep.reference })}
        />
      ) : (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">Pay with</h2>
          <div className="connect-prompt flex flex-col items-start gap-3 rounded-lg border border-foreground/15 p-4">
            <p>Connect a wallet to see which of your tokens can pay for this card.</p>
            <ConnectWalletButton />
          </div>
        </section>
      )}

      <p className="cashback-line">
        You get back {formatMoney(cashbackValue(packageValue), currency, { cents: true })} of {item.stock.company} stock
      </p>
    </div>
  );
}

type ConnectedProps = {
  address: string;
  item: CatalogueItem;
  packageValue: number;
  charge: Charge;
  payment: ReturnType<typeof usePayment>;
  fulfil: ReturnType<typeof useFulfil>["state"];
  onRetryFulfil: () => void;
};

function ConnectedCheckout({
  address,
  item,
  packageValue,
  charge,
  payment: { state: payment, pay, recheck, reset },
  fulfil,
  onRetryFulfil,
}: ConnectedProps) {
  const { state: tokens, retry } = useWalletTokens(address);
  const [chosen, setChosen] = useState<string | null>(null);
  const locked = isPaymentLocked(payment);

  let body: ReactNode;
  let selectedRow = null;
  if (tokens.status === "loading") {
    body = <p className="text-foreground/60">Loading your tokens...</p>;
  } else if (tokens.status === "error") {
    body = (
      <div className="flex flex-col items-start gap-2">
        <p>{tokens.message}</p>
        <button type="button" onClick={retry} className="underline">
          Try again
        </button>
      </div>
    );
  } else if (tokens.data.tokens.length === 0) {
    body = <p>No tokens worth at least {formatMoney(tokens.data.minValueUsd, "USD")} with a known price in this wallet.</p>;
  } else {
    const { rows, suggested } = buildRows(tokens.data, charge);
    selectedRow = rows.find((r) => r.key === chosen && r.affordable) ?? rows.find((r) => r.key === suggested) ?? null;
    body = (
      <PayWithList
        rows={rows}
        suggested={suggested}
        selected={selectedRow?.key ?? null}
        onSelect={(key) => {
          setChosen(key);
          if (payment.step === "error") reset();
        }}
        disabled={locked}
      />
    );
  }

  return (
    <>
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Pay with</h2>
        {body}
      </section>
      <PaymentPanel
        state={payment}
        canPay={!!selectedRow}
        payLabel={selectedRow ? `Pay with ${selectedRow.symbol}` : "Choose a token"}
        onPay={() => selectedRow && pay({ item: item.id, package: packageValue, mint: selectedRow.mint })}
        onRecheck={recheck}
        fulfil={fulfil}
        onRetryFulfil={onRetryFulfil}
      />
    </>
  );
}
