"use client";

import { useEffect, useState } from "react";
import type { ApiError, CatalogueResponse, QuoteResponse, SliceOrderSummary } from "@/lib/api-types";
import { findItem } from "@/lib/catalogue";
import { formatMoney, formatPercent, formatTokenAmount } from "@/lib/format";
import { cashbackValue } from "@/lib/pricing";
import { holdingValue, type Holding } from "@/lib/slices";
import { PayWithList } from "@/components/checkout/PayWithList";
import type { PayRow } from "@/components/checkout/rows";
import { SlicesView } from "@/components/slices/SlicesView";

// Fixed sample data. Only prices are live (from /api/catalogue and /api/quote, the same CoinGecko
// routes the real app uses). Nothing here touches a wallet, Bitrefill, a transaction or the database.
const SAMPLE_TOKENS = [
  { mint: "So11111111111111111111111111111111111111112", symbol: "SOL", name: "Solana", balance: 0.8, native: true },
  { mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", symbol: "USDC", name: "USD Coin", balance: 120, native: false },
  { mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", symbol: "JUP", name: "Jupiter", balance: 500, native: false },
  { mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", symbol: "Bonk", name: "Bonk", balance: 2_000_000, native: false },
] as const;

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

const SAMPLE_ORDERS: SliceOrderSummary[] = [
  { id: DEMO_ORDER_ID, createdAt: "2026-12-10T14:20:00Z", status: "cashback_sent", testMode: false, itemName: "GTA 6", package: { value: 80, currency: "USD" }, cashback: { amountUi: 0.018, usdValue: 4, symbol: "TTWO" } },
  { id: "demo-2", createdAt: "2026-11-21T09:05:00Z", status: "cashback_sent", testMode: false, itemName: "Netflix", package: { value: 50, currency: "EUR" }, cashback: { amountUi: 0.045, usdValue: 2.7, symbol: "NFLXx" } },
  { id: "demo-3", createdAt: "2026-11-02T18:40:00Z", status: "cashback_sent", testMode: false, itemName: "Amazon", package: { value: 50, currency: "EUR" }, cashback: { amountUi: 0.011, usdValue: 2.7, symbol: "AMZNx" } },
  { id: "demo-4", createdAt: "2026-10-15T12:00:00Z", status: "cashback_sent", testMode: false, itemName: "Apple", package: { value: 50, currency: "EUR" }, cashback: { amountUi: 0.008, usdValue: 2.7, symbol: "AAPLx" } },
  { id: "demo-5", createdAt: "2026-09-28T20:15:00Z", status: "cashback_sent", testMode: false, itemName: "Google Play", package: { value: 20, currency: "EUR" }, cashback: { amountUi: 0.004, usdValue: 1.08, symbol: "GOOGLx" } },
];

function SampleLabel() {
  return <p className="sample-label text-sm font-semibold">SAMPLE DATA, no real transaction</p>;
}

type Prices = {
  catalogue: CatalogueResponse;
  quotes: (QuoteResponse | null)[];
};

export function DemoFlow() {
  const [prices, setPrices] = useState<Prices | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [paid, setPaid] = useState(false);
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

  if (error) return <p role="alert">Live prices are unavailable right now: {error}</p>;
  if (!prices) return <p className="text-foreground/60">Loading live prices...</p>;

  const gta = findItem("gta-6")!;
  const stockPrice = (id: string) => prices.catalogue.items.find((i) => i.id === id)?.stockPrice ?? null;

  // Checkout rows: sample balances, live prices and amounts for the $80 card.
  const rows: PayRow[] = SAMPLE_TOKENS.flatMap((t, i) => {
    const q = prices.quotes[i];
    if (!q) return [];
    // As in the real checkout, USDC pays 1:1 for the USD due.
    const cost = t.symbol === "USDC" ? 80 : q.amount;
    const usd = q.token.price;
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
        price: { usd, eur: usd },
        value: { usd: t.balance * usd, eur: t.balance * usd },
        change24hPct: q.token.change24hPct,
        priceSource: q.token.priceSource,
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
  const cashbackUsd = cashbackValue(80);
  const cashbackTtwo = ttwo ? cashbackUsd / ttwo.usd : null;

  return (
    <div className="demo flex flex-col gap-10">
      <section className="demo-step flex flex-col gap-3 rounded-lg border border-foreground/20 p-4">
        <SampleLabel />
        <h2 className="text-xl font-semibold">1. A sample wallet</h2>
        <ul className="flex flex-col gap-1 text-sm">
          {rows.map((r) => (
            <li key={r.key} className="flex flex-wrap justify-between gap-x-3">
              <span>
                {formatTokenAmount(r.balance)} {r.symbol}
              </span>
              <span className="font-mono">
                {formatMoney(Math.round(r.value.usd * 100) / 100, "USD", { cents: true })} · 24h {formatPercent(r.change24hPct)}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="demo-step flex flex-col gap-4 rounded-lg border border-foreground/20 p-4">
        <SampleLabel />
        <h2 className="text-xl font-semibold">2. Checkout: {gta.name}</h2>
        <p>{gta.checkoutNote}</p>
        <p>List price: {formatMoney(80, "USD", { cents: true })}</p>
        <PayWithList rows={rows} suggested={suggested?.key ?? null} selected={selected?.key ?? null} onSelect={setChosen} disabled={paid} />
        <p>You get back {formatMoney(cashbackUsd, "USD", { cents: true })} of Take-Two stock</p>
        {selected && (
          <p className="font-semibold">
            You pay {formatTokenAmount(selected.cost)} {selected.symbol}
          </p>
        )}
        <button
          type="button"
          onClick={() => {
            setPaid(true);
            document.getElementById("demo-order")?.scrollIntoView({ behavior: "smooth" });
          }}
          className="rounded-md border border-foreground px-4 py-3"
        >
          {paid ? "Sample payment received" : `Pay with ${selected?.symbol ?? "a token"} (sample, nothing is sent)`}
        </button>
      </section>

      <section id="demo-order" className="demo-step flex flex-col gap-4 rounded-lg border border-foreground/20 p-4">
        <SampleLabel />
        <h2 className="text-xl font-semibold">3. Your order</h2>
        <DemoCard cashbackUsd={cashbackUsd} cashbackTtwo={cashbackTtwo} />
      </section>

      <section id="demo-slices" className="demo-step flex flex-col gap-4 rounded-lg border border-foreground/20 p-4">
        <SampleLabel />
        <h2 className="text-xl font-semibold">4. My Slices, after a few months</h2>
        <SlicesView holdings={holdings} orders={SAMPLE_ORDERS} orderHref={() => "#demo-order"} />
      </section>
    </div>
  );
}

function DemoCard({ cashbackUsd, cashbackTtwo }: { cashbackUsd: number; cashbackTtwo: number | null }) {
  const [revealed, setRevealed] = useState(false);
  return (
    <div className="card-panel flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h3 className="text-lg font-semibold">GTA 6</h3>
        <p className="text-foreground/60">Xbox gift card (US): $80</p>
      </div>
      {revealed ? (
        <div className="flex flex-col gap-1">
          <p>
            Code: <span className="font-mono">{SAMPLE_CODE}</span> (sample, not redeemable)
          </p>
          <p className="text-sm">How to redeem: on a real order, the card provider&apos;s instructions appear here.</p>
        </div>
      ) : (
        <div className="flex flex-col items-start gap-1">
          <button type="button" onClick={() => setRevealed(true)} className="rounded-md border border-foreground px-4 py-2">
            Reveal code
          </button>
          <p className="text-xs text-foreground/60">On a real order, your wallet signs a free message first.</p>
        </div>
      )}
      <p>
        Cashback: {cashbackTtwo != null ? `${formatTokenAmount(cashbackTtwo)} TTWO ` : ""}({formatMoney(cashbackUsd, "USD", { cents: true })}) of Take-Two stock. On a real order this links to the transaction on Solscan.
      </p>
    </div>
  );
}
