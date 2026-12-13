"use client";

import { use, useEffect, useState, type ReactNode } from "react";
import { browser } from "react-dom";
import Link from "next/link";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { WalletReadyState } from "@solana/wallet-adapter-base";
import { fullRate, ratesFor, type CatalogueItem } from "@/lib/catalogue";
import { cashbackValue } from "@/lib/pricing";
import { formatMoney, formatTokenAmount } from "@/lib/format";
import { emptyStateMessage } from "@/lib/checkout-tokens";
import { CountUp, Reveal } from "@/components/ui/motion";
import { StubField, Ticket, TicketPrice } from "@/components/ui/Ticket";
import { StockIcon } from "@/components/ui/TokenIcon";
import { DockSlot } from "@/components/ui/DockSlot";
import { PoolMeter } from "@/components/ui/PoolMeter";
import { poolData, usePool } from "@/components/ui/usePool";
import { CashbackRate, type ShownRate } from "./CashbackRate";
import { objectLabel } from "@/components/shop/ShopTicket";
import { OpenInWallet } from "./OpenInWallet";
import { PackagePicker } from "./PackagePicker";
import { PayWithList } from "./PayWithList";
import { exactAmount, PaymentPanel } from "./PaymentPanel";
import { buildRows, type Charge, type PayRow } from "./rows";
import { useFulfil } from "./useFulfil";
import { isPaymentLocked, usePayment } from "./usePayment";
import { useWalletTokens } from "./useWalletTokens";

type Props = {
  item: CatalogueItem;
  /** Set in TEST_MODE: every card is charged this much in USD. */
  testPriceUsd: number | null;
  /** Title, subtitle and note, rendered on the server. */
  header: ReactNode;
};

/**
 * No wallet in this browser on a phone: offer to open the page in a wallet app instead.
 * Checkout renders only in the browser, so navigator is available here.
 */
function useNoWalletOnPhone(): boolean {
  const { wallets } = useWallet();
  const phone = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || window.matchMedia("(pointer: coarse) and (max-width: 719.98px)").matches;
  const installed = wallets.some((w) => w.readyState === WalletReadyState.Installed);
  return phone && !installed;
}

export function Checkout({ item, testPriceUsd, header }: Props) {
  // Wallet state lives in the browser, so this part renders on the client only.
  use(browser("Wallet connection state only exists in the browser."));
  const { publicKey } = useWallet();
  const { setVisible } = useWalletModal();
  const noWalletOnPhone = useNoWalletOnPhone();
  const [packageValue, setPackageValue] = useState(item.bitrefill.packages[0]);
  const { currency } = item.bitrefill;
  const charge: Charge = testPriceUsd != null ? { value: testPriceUsd, currency: "USD" } : { value: packageValue, currency };
  const payment = usePayment();
  const locked = isPaymentLocked(payment.state);
  const order = useFulfil();
  const paid = payment.state.step === "paid" ? payment.state : null;
  const { fulfil } = order;
  const [selectedRow, setSelectedRow] = useState<PayRow | null>(null);
  // The cashback rate: locked in the prepared quote once there is one; before that, the server's
  // preview for this amount and wallet (pool budget and monthly cap); until it loads, the full rate.
  const poolState = usePool({ item: item.id, package: packageValue, wallet: publicKey?.toBase58() ?? null });
  const pool = poolData(poolState);
  const s = payment.state;
  const prep = s.step === "signing" || s.step === "confirming" || s.step === "paid" ? s.prep : null;
  const { baseRate, boostRate } = ratesFor(item.id);
  const rate: ShownRate = prep?.cashback
    ? prep.cashback
    : pool?.preview
      ? { base: pool.preview.baseRate, boost: pool.preview.boosted ? pool.preview.boostRate : 0, total: pool.preview.rate, noBoost: pool.preview.noBoost }
      : { base: baseRate, boost: boostRate, total: fullRate(item.id) };
  // Payment received: create the order and move to its page.
  useEffect(() => {
    if (paid) void fulfil({ signature: paid.signature, reference: paid.prep.reference });
  }, [paid, fulfil]);

  const summary = (
    <Reveal>
      <Ticket
        itemId={item.id}
        label={objectLabel(item)}
        title={item.name}
        subtitle={item.cardLabel}
        stub={
          <StubField label="Slice" icon={<StockIcon itemId={item.id} />}>
            <span className="cashback-line">
              You get back <span className="accent">{formatMoney(cashbackValue(packageValue, rate.total), currency, { cents: true })}</span> of {item.stock.company} stock
            </span>
          </StubField>
        }
      >
        <TicketPrice caption="Card value">
          <CountUp key={packageValue} value={packageValue} format={(n) => formatMoney(Math.round(n), currency)} />
        </TicketPrice>
      </Ticket>
    </Reveal>
  );

  const payPanel = publicKey ? (
    <PaymentPanel
      state={payment.state}
      canPay={!!selectedRow}
      payLabel={selectedRow ? `Pay with ${selectedRow.symbol}` : "Choose a token"}
      estimate={selectedRow ? `${formatTokenAmount(selectedRow.cost)} ${selectedRow.symbol}` : null}
      estimateExact={selectedRow ? `${exactAmount(selectedRow.cost, selectedRow.decimals)} ${selectedRow.symbol}` : null}
      onPay={() => selectedRow && payment.pay({ item: item.id, package: packageValue, mint: selectedRow.mint })}
      onRecheck={payment.recheck}
      fulfil={order.state}
      onRetryFulfil={() => paid && fulfil({ signature: paid.signature, reference: paid.prep.reference })}
    />
  ) : noWalletOnPhone ? (
    <OpenInWallet />
  ) : (
    <section className="pay grain">
      <div className="flex items-center gap-3">
        <span className="flex-1 pl-2 text-sm text-[var(--grey-200)]">Connect a wallet to pay.</span>
        <button type="button" className="btn btn-light" onClick={() => setVisible(true)}>
          Connect wallet
        </button>
      </div>
    </section>
  );

  return (
    <div className="grid gap-8 min-[720px]:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] min-[720px]:gap-12">
      <div className="flex min-w-0 flex-col gap-7">
        {header}

        {!paid && order.state.step === "working" && (
          <p className="resume-order body-dark text-sm">Getting your card for your earlier payment...</p>
        )}
        {!paid && order.state.step === "error" && (
          <p className="resume-order body-dark text-sm" role="alert">
            {order.state.message}
          </p>
        )}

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

        <div className="price-summary body-dark flex flex-col gap-1 text-[15px]">
          <p>List price: {formatMoney(packageValue, currency, { cents: true })}</p>
          {testPriceUsd != null && (
            <p className="test-price font-semibold text-[var(--off-white)]">Test price: {formatMoney(testPriceUsd, "USD", { cents: true })}</p>
          )}
        </div>

        <div className="flex flex-col gap-3">
          <CashbackRate rate={rate} locked={!!prep?.cashback} />
          <PoolMeter pool={poolState} />
        </div>

        <section className="flex flex-col gap-3">
          <h2 className="label-dark">Pay with</h2>
          {publicKey ? (
            <ConnectedTokens
              key={publicKey.toBase58()}
              address={publicKey.toBase58()}
              charge={charge}
              payment={payment}
              onSelected={setSelectedRow}
            />
          ) : (
            <div className="connect-prompt flex flex-col items-start gap-3 rounded-3xl border border-white/15 p-5">
              <p className="body-dark">Connect a wallet to see which of your tokens can pay for this card.</p>
              <button type="button" className="btn btn-light btn-sm" onClick={() => setVisible(true)}>
                Connect wallet
              </button>
            </div>
          )}
        </section>

        <div className="phone-only">{summary}</div>
      </div>

      <div className="flex min-w-0 flex-col gap-4">
        <div className="desktop-only">{summary}</div>
        <DockSlot>{payPanel}</DockSlot>
      </div>
    </div>
  );
}

type TokensProps = {
  address: string;
  charge: Charge;
  payment: ReturnType<typeof usePayment>;
  onSelected: (row: PayRow | null) => void;
};

function ConnectedTokens({ address, charge, payment: { state: payment, reset }, onSelected }: TokensProps) {
  const { state: tokens, retry } = useWalletTokens(address);
  const [chosen, setChosen] = useState<string | null>(null);
  const locked = isPaymentLocked(payment);

  let body: ReactNode;
  let selectedRow: PayRow | null = null;
  if (tokens.status === "loading") {
    // The shape of a short token list, so the page below does not jump when the list arrives.
    body = (
      <ul className="token-list" aria-busy="true">
        <li className="token-row token-row-static">
          <span className="token-meta">Loading your tokens...</span>
        </li>
        <li className="token-row token-row-static" aria-hidden />
        <li className="token-row token-row-static" aria-hidden />
      </ul>
    );
  } else if (tokens.status === "error") {
    body = (
      <div className="flex flex-col items-start gap-2">
        <p className="body-dark">{tokens.message}</p>
        <button type="button" onClick={retry} className="link-under">
          Try again
        </button>
      </div>
    );
  } else {
    const { rows, suggested } = buildRows(tokens.data, charge);
    selectedRow = rows.find((r) => r.key === chosen && r.affordable) ?? rows.find((r) => r.key === suggested) ?? null;
    // No token can pay: say what is missing, with the figures from the SOL requirement estimate.
    // Listed tokens that cannot pay stay visible above it, disabled with their own reason.
    const empty = rows.some((r) => r.affordable) ? null : (
      <div className="checkout-empty flex flex-col items-start gap-2" role="status">
        <p className="body-dark">
          {emptyStateMessage({ address, charge, solLamports: tokens.data.solLamports, requirementLamports: tokens.data.solRequirement.token.total })}
        </p>
        <Link href="/demo" className="link-under text-[15px] font-semibold">
          Try the demo, no wallet needed
        </Link>
      </div>
    );
    body = (
      <>
        {rows.length > 0 && (
          <PayWithList
            rows={rows}
            suggested={suggested}
            selected={selectedRow?.key ?? null}
            charge={charge}
            onSelect={(key) => {
              setChosen(key);
              if (payment.step === "error") reset();
            }}
            disabled={locked}
          />
        )}
        {empty}
      </>
    );
  }

  const selectedKey = selectedRow?.key ?? null;
  const selectedCost = selectedRow?.cost ?? null;
  useEffect(() => {
    onSelected(selectedRow);
    // Report only when the selection or its cost changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey, selectedCost, onSelected]);

  return <>{body}</>;
}
