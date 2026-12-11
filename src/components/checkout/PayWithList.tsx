"use client";

import { useState } from "react";
import type { WalletToken } from "@/lib/api-types";
import type { Currency } from "@/lib/catalogue";
import { canAfford, priceIn, tokenAmountFor } from "@/lib/pricing";
import { formatMoney, formatPercent, formatTokenAmount } from "@/lib/format";
import { CoinGeckoAttribution } from "@/components/CoinGeckoAttribution";
import { useWalletTokens } from "./useWalletTokens";

type Props = { address: string; packageValue: number; currency: Currency };

type Row = WalletToken & { key: string; cost: number; affordable: boolean };

function buildRows(tokens: WalletToken[], packageValue: number, currency: Currency): { rows: Row[]; suggested: string | null } {
  const rows = tokens.map((t) => {
    const cost = tokenAmountFor(packageValue, priceIn(t.price, currency), t.decimals);
    return { ...t, key: `${t.native ? "native" : "spl"}:${t.mint}`, cost, affordable: canAfford(t.balance, cost, t.native) };
  });
  // Suggested: the affordable token with the highest 24 hour gain.
  let suggested: Row | null = null;
  for (const r of rows) {
    if (!r.affordable || r.change24hPct == null) continue;
    if (!suggested || r.change24hPct > (suggested.change24hPct ?? -Infinity)) suggested = r;
  }
  return { rows, suggested: suggested?.key ?? null };
}

export function PayWithList({ address, packageValue, currency }: Props) {
  const { state, retry } = useWalletTokens(address);
  const [chosen, setChosen] = useState<string | null>(null);

  if (state.status === "loading") return <p className="text-foreground/60">Loading your tokens...</p>;
  if (state.status === "error") {
    return (
      <div className="flex flex-col items-start gap-2">
        <p>{state.message}</p>
        <button type="button" onClick={retry} className="underline">
          Try again
        </button>
      </div>
    );
  }

  const { tokens, minValueUsd } = state.data;
  if (tokens.length === 0) {
    return <p>No tokens worth at least {formatMoney(minValueUsd, "USD")} with a known price in this wallet.</p>;
  }

  const { rows, suggested } = buildRows(tokens, packageValue, currency);
  const chosenRow = rows.find((r) => r.key === chosen && r.affordable);
  const selected = chosenRow?.key ?? suggested;

  return (
    <div className="flex flex-col gap-2">
      <ul className="pay-with-list flex flex-col gap-2">
        {rows.map((r) => (
          <li key={r.key}>
            <label
              className={`flex items-center gap-3 rounded-md border p-3 ${
                r.affordable ? "cursor-pointer" : "cursor-not-allowed opacity-40"
              } ${selected === r.key ? "border-foreground" : "border-foreground/15"}`}
            >
              <input
                type="radio"
                name="pay-with"
                value={r.key}
                disabled={!r.affordable}
                checked={selected === r.key}
                onChange={() => setChosen(r.key)}
              />
              <span className="flex flex-1 flex-col">
                <span className="font-semibold">
                  {r.symbol}
                  {r.key === suggested && (
                    <span className="ml-2 rounded border border-foreground/30 px-1.5 text-xs font-normal">Suggested</span>
                  )}
                </span>
                <span className="text-sm text-foreground/60">
                  {r.name} · Balance {formatTokenAmount(r.balance)} · 24h {formatPercent(r.change24hPct)}
                </span>
              </span>
              <span className="flex flex-col items-end text-right">
                <span className="font-mono">
                  {formatTokenAmount(r.cost)} {r.symbol}
                </span>
                {!r.affordable && <span className="text-xs">Not enough balance</span>}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <CoinGeckoAttribution onchain={rows.some((r) => r.priceSource === "onchain")} />
    </div>
  );
}
