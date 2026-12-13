"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { ApiError, CatalogueResponse, QuoteResponse, SliceOrderSummary } from "@/lib/api-types";
import { findItem, fullRate } from "@/lib/catalogue";
import { SAMPLE_TOKENS } from "@/lib/sample-tokens";
import { formatMoney, formatTokenAmount } from "@/lib/format";
import { cashbackValue } from "@/lib/pricing";
import { holdingValue, type Holding } from "@/lib/slices";
import { change24h, formatTokenShort, PayWithList } from "@/components/checkout/PayWithList";
import type { PayRow } from "@/components/checkout/rows";
import { OrderTicketShell, useStubDrop } from "@/components/orders/OrderTicket";
import { objectLabel } from "@/components/shop/ShopTicket";
import { OrderHistory, SlicesSummary } from "@/components/slices/SlicesView";
import { Dock } from "@/components/ui/Dock";
import { TopoArt } from "@/components/ui/TopoArt";
import { CountUp, prefersReducedMotion } from "@/components/ui/motion";
import { StubField, Ticket, TicketPrice } from "@/components/ui/Ticket";
import { StockIcon, TokenIcon } from "@/components/ui/TokenIcon";

// Fixed sample data. Only prices are live (from /api/catalogue and /api/quote, the same CoinGecko
// routes the real app uses). Nothing here touches a wallet, Bitrefill, a transaction or the database.
// SAMPLE_TOKENS: the fixed sample wallet (src/lib/sample-tokens.ts).

/** Stock tokens the sample customer collected over a few months (UI units). */
const SAMPLE_HOLDINGS: Record<string, number> = {
  "gta-6": 0.036,
  netflix: 0.05,
  apple: 0.012,
  amazon: 0.02,
  "google-play": 0.015,
};

const DEMO_ORDER_ID = "demo-order";
const SAMPLE_CODE = "SAMPLE-7Q2K-XXXX";

// Orders at different rates: 5% (1% Slice rate + 4% launch boost), 2% (1% + 1%), and one Amazon
// order at the 1% Slice rate only (made after the sample wallet hit its monthly boost limit).
const SAMPLE_ORDERS: SliceOrderSummary[] = [
  { id: DEMO_ORDER_ID, createdAt: "2026-12-10T14:20:00Z", status: "cashback_sent", testMode: false, itemName: "GTA 6", package: { value: 80, currency: "USD" }, cashback: { amountUi: 0.018, usdValue: 4, symbol: "TTWO", rate: 0.05 } },
  { id: "demo-2", createdAt: "2026-11-21T09:05:00Z", status: "cashback_sent", testMode: false, itemName: "Netflix", package: { value: 50, currency: "EUR" }, cashback: { amountUi: 0.018, usdValue: 1.08, symbol: "NFLXx", rate: 0.02 } },
  { id: "demo-3", createdAt: "2026-11-02T18:40:00Z", status: "cashback_sent", testMode: false, itemName: "Amazon", package: { value: 50, currency: "EUR" }, cashback: { amountUi: 0.0022, usdValue: 0.54, symbol: "AMZNx", rate: 0.01 } },
  { id: "demo-4", createdAt: "2026-10-15T12:00:00Z", status: "cashback_sent", testMode: false, itemName: "Apple", package: { value: 50, currency: "EUR" }, cashback: { amountUi: 0.0032, usdValue: 1.08, symbol: "AAPLx", rate: 0.02 } },
  { id: "demo-5", createdAt: "2026-09-28T20:15:00Z", status: "cashback_sent", testMode: false, itemName: "Google Play", package: { value: 20, currency: "EUR" }, cashback: { amountUi: 0.0016, usdValue: 0.43, symbol: "GOOGLx", rate: 0.02 } },
];

const usd = (n: number) => formatMoney(Math.round(n * 100) / 100, "USD", { cents: true });

function SampleLabel() {
  return <p className="sample-label sample-label-dark">SAMPLE DATA, no real transaction</p>;
}

type Prices = {
  catalogue: CatalogueResponse;
  quotes: (QuoteResponse | null)[];
};

type Step = 1 | 2 | 3 | 4;

export function DemoFlow() {
  const [prices, setPrices] = useState<Prices | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [step, setStepState] = useState<Step>(1);
  const [chosen, setChosen] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const catRes = await fetch("/api/catalogue");
        const catalogue = (await catRes.json()) as CatalogueResponse | ApiError;
        if ("error" in catalogue) throw new Error(catalogue.error.message);
        const quotes = await Promise.all(
          SAMPLE_TOKENS.map(async (t) => {
            const r = await fetch(`/api/quote?item=gta-6&package=80&mint=${t.mint}`);
            const q = (await r.json()) as QuoteResponse | ApiError;
            return "error" in q ? null : q;
          }),
        );
        if (!cancelled) setPrices({ catalogue, quotes });
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Prices are unavailable right now.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const setStep = (n: Step) => {
    setStepState(n);
    window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  };

  if (error || !prices) {
    return (
      <section className="demo panel panel-dark panel-first grain">
        <TopoArt panel="demo" />
        <div className="inner flex flex-col items-start gap-6">
          <SampleLabel />
          {error ? (
            <p role="alert" className="text-[17px]">
              Live prices are unavailable right now: {error}
            </p>
          ) : (
            <p className="body-dark flex items-center gap-3 text-[17px]">
              <span className="spinner" aria-hidden />
              Loading live prices...
            </p>
          )}
        </div>
      </section>
    );
  }

  const gta = findItem("gta-6")!;
  const stockPrice = (id: string) => prices.catalogue.items.find((i) => i.id === id)?.stockPrice ?? null;

  // Checkout rows: sample balances, live prices and amounts for the $80 card.
  const rows: PayRow[] = SAMPLE_TOKENS.flatMap((t, i) => {
    const q = prices.quotes[i];
    if (!q) return [];
    // As in the real checkout, USDC pays 1:1 for the USD due.
    const cost = t.symbol === "USDC" ? 80 : q.amount;
    const price = q.token.price;
    const affordable = t.balance >= cost;
    return [
      {
        symbol: t.symbol,
        name: t.name,
        mint: t.mint,
        native: t.native,
        program: t.native ? "native" : "token",
        decimals: q.token.decimals,
        uiMultiplier: 1,
        balance: t.balance,
        price: { usd: price, eur: price },
        value: { usd: t.balance * price, eur: t.balance * price },
        change24hPct: q.token.change24hPct,
        priceSource: q.token.priceSource,
        icon: prices.catalogue.tokenIcons?.[t.coingeckoId] ?? null,
        key: `${t.native ? "native" : "spl"}:${t.mint}`,
        cost,
        affordable,
        shortfall: affordable ? null : "balance",
      } satisfies PayRow,
    ];
  });
  let suggested: PayRow | null = null;
  for (const r of rows) {
    if (r.affordable && r.change24hPct != null && (!suggested || r.change24hPct > (suggested.change24hPct ?? -Infinity))) suggested = r;
  }
  const selected = rows.find((r) => r.key === chosen && r.affordable) ?? suggested;

  // Sample My Slices: fixed amounts, live values.
  const holdings: Holding[] = Object.entries(SAMPLE_HOLDINGS).flatMap(([itemId, amount]) => {
    const item = findItem(itemId);
    const p = stockPrice(itemId);
    if (!item || !p) return [];
    return [{ itemId, symbol: item.stock.symbol, company: item.stock.company, amount, price: { usd: p.usd, eur: p.eur }, value: holdingValue(amount, p), change24hPct: p.change24hPct }];
  });

  const ttwo = stockPrice("gta-6");
  const cashbackUsd = cashbackValue(80, fullRate("gta-6"));
  const cashbackTtwo = ttwo ? cashbackUsd / ttwo.usd : null;

  const copy: Record<Step, [string, string]> = {
    1: ["Start with a wallet.", "Any tokens will do."],
    2: ["Pick a card.", `Pay with ${selected?.symbol ?? "any token"}.`],
    3: ["Card delivered.", "Slice sent."],
    4: ["Your slices.", "Yours to keep."],
  };
  const [h1, h2] = copy[step];

  const back = step > 1 ? () => setStep((step - 1) as Step) : null;
  const next = step < 4 ? () => setStep((step + 1) as Step) : null;

  return (
    <>
      <section className="demo panel panel-dark panel-first grain">
        <TopoArt panel="demo" />
        <div className="inner demo-grid">
          <div className="demo-copy">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <SampleLabel />
              <div className="demo-dots" role="group" aria-label={`Step ${step} of 4`}>
                {([1, 2, 3, 4] as Step[]).map((i) => (
                  <button key={i} type="button" aria-label={`Step ${i}`} aria-current={i === step ? "step" : undefined} data-reached={i <= step} data-after={i > step} onClick={() => setStep(i)}>
                    <span />
                  </button>
                ))}
              </div>
            </div>
            <h1 className="demo-h1">
              {h1}
              <br />
              <span className="muted-dark">{h2}</span>
            </h1>
            {step === 1 && <p className="demo-note">A guided sample of buying GTA 6 with a token and getting a slice of Take-Two. Balances are made up; prices are live.</p>}
            <div className="desktop-only mt-9 flex items-center gap-2.5">
              {back && (
                <button type="button" className="btn btn-outline-dark" onClick={back}>
                  Back
                </button>
              )}
              {next ? (
                <button type="button" className="btn btn-light" onClick={next}>
                  Next
                </button>
              ) : (
                <Link href="/" className="btn btn-primary">
                  Start shopping
                </Link>
              )}
            </div>
          </div>

          <div className="demo-stage" key={step}>
            {step === 1 && <WalletStep rows={rows} />}
            {step === 2 && (
              <div className="demo-step flex flex-col gap-4">
                <p className="body-dark text-[15px]">
                  {gta.checkoutNote} List price: {formatMoney(80, "USD", { cents: true })}
                </p>
                <PayWithList rows={rows} suggested={suggested?.key ?? null} selected={selected?.key ?? null} onSelect={setChosen} disabled={false} charge={{ value: 80, currency: "USD" }} />
                <Ticket
                  itemId={gta.id}
                  label={objectLabel(gta)}
                  objectHref={`/checkout/${gta.id}`}
                  title={gta.name}
                  subtitle={gta.cardLabel}
                  stub={
                    <StubField label="Slice" icon={<StockIcon itemId={gta.id} />}>
                      You get back <span className="accent">{usd(cashbackUsd)}</span> of Take-Two stock
                    </StubField>
                  }
                >
                  <TicketPrice caption="Card value">
                    <CountUp value={80} format={(n) => formatMoney(Math.round(n), "USD")} />
                  </TicketPrice>
                </Ticket>
                <div className="pay grain">
                  <div className="flex items-center gap-3">
                    <div className="flex flex-none flex-col gap-0.5 pl-2">
                      <span className="text-[12.5px] text-[var(--grey-300)]">You pay</span>
                      <span className="tnum text-[17px] font-semibold whitespace-nowrap">{selected ? `≈ ${formatTokenAmount(selected.cost)} ${selected.symbol}` : "–"}</span>
                    </div>
                    <button type="button" className="btn btn-primary flex-1" disabled={!selected} onClick={() => setStep(3)}>
                      Pay with {selected?.symbol ?? "a token"}
                    </button>
                  </div>
                </div>
              </div>
            )}
            {step === 3 && <OrderStep cashbackUsd={cashbackUsd} cashbackTtwo={cashbackTtwo} />}
            {step === 4 && (
              <div className="demo-step demo-slices">
                <SlicesSummary holdings={holdings} sample />
              </div>
            )}
          </div>
        </div>
      </section>

      {step === 4 && <OrderHistory orders={SAMPLE_ORDERS} sample onOrder={(id) => id === DEMO_ORDER_ID && setStep(3)} />}

      <Dock>
        {back && (
          <button type="button" className="btn btn-ghost text-[15px] font-medium" onClick={back}>
            Back
          </button>
        )}
        {next ? (
          <button type="button" className="btn btn-light flex-1" onClick={next}>
            Next
          </button>
        ) : (
          <Link href="/" className="btn btn-primary flex-1">
            Start shopping
          </Link>
        )}
      </Dock>
    </>
  );
}

function WalletStep({ rows }: { rows: PayRow[] }) {
  const total = rows.reduce((sum, r) => sum + r.value.usd, 0);
  return (
    <div className="demo-step">
      <p className="total-caption px-1">Sample wallet</p>
      <p className="demo-total fit-total" style={{ "--chars": usd(total).length } as React.CSSProperties}>
        <CountUp value={total} format={usd} />
      </p>
      <ul className="token-list" aria-label="Sample wallet">
        {rows.map((r) => (
          <li key={r.key} className="token-row token-row-static">
            <TokenIcon src={r.icon ?? null} symbol={r.symbol} size={28} className="token-row-icon" />
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="token-name">{r.name}</span>
                <span className="token-ticker">{r.symbol}</span>
              </span>
              <span className="token-meta tnum">
                <span className="whitespace-nowrap">{formatTokenShort(r.balance)} {r.symbol}</span> · <span className="whitespace-nowrap">{change24h(r.change24hPct)}</span>
              </span>
            </span>
            <span className="token-cost">{usd(r.value.usd)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function OrderStep({ cashbackUsd, cashbackTtwo }: { cashbackUsd: number; cashbackTtwo: number | null }) {
  const [revealed, setRevealed] = useState(false);
  const dropped = useStubDrop(true);
  const code = revealed ? (
    <>
      <div className="code-row">
        <span className="gift-code">{SAMPLE_CODE}</span>
      </div>
      <p className="code-note">(sample, not redeemable)</p>
      <div className="instructions">
        <h3>How to redeem</h3>
        <p>On a real order, the card provider&apos;s instructions appear here.</p>
      </div>
    </>
  ) : (
    <>
      <div className="code-dots" aria-label="Code hidden">
        •••••-•••••-•••••-•••••-•••••
      </div>
      <button type="button" onClick={() => setRevealed(true)} className="btn btn-primary mt-[18px]">
        Reveal code
      </button>
      <p className="code-note">On a real order, your wallet signs a free message first.</p>
    </>
  );
  return (
    <div className="demo-step">
      <OrderTicketShell
        itemId="gta-6"
        label="Xbox gift card"
        title="GTA 6 · $80 Xbox card"
        status="Delivered"
        code={code}
        cashback={
          <>
            <span className="stub-value transition-opacity duration-(--dur-quick)" style={{ opacity: dropped ? 1 : 0 }}>
              Cashback:{" "}
              {dropped ? (
                <span className="accent tabular-nums">
                  {cashbackTtwo != null && (
                    <>
                      <CountUp value={cashbackTtwo} format={(n) => formatTokenAmount(n)} /> TTWO{" "}
                    </>
                  )}
                  (<CountUp value={cashbackUsd} format={usd} />)
                </span>
              ) : null}{" "}
              of Take-Two stock.
            </span>
            <span className="cashback-note">Rate: 5%, 1% Slice rate + 4% launch boost</span>
            <span className="cashback-note">On a real order this links to the transaction on Solscan.</span>
          </>
        }
        orderNo={DEMO_ORDER_ID}
        dropped={dropped}
      />
    </div>
  );
}
