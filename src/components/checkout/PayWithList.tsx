"use client";

import { formatPercent, formatTokenAmount } from "@/lib/format";
import { CoinGeckoAttribution } from "@/components/CoinGeckoAttribution";
import type { PayRow } from "./rows";

type Props = {
  rows: PayRow[];
  suggested: string | null;
  selected: string | null;
  onSelect: (key: string) => void;
  disabled: boolean;
};

export function PayWithList({ rows, suggested, selected, onSelect, disabled }: Props) {
  return (
    <div className="flex flex-col gap-2">
      <ul className="pay-with-list flex flex-col gap-2">
        {rows.map((r) => (
          <li key={r.key}>
            <label
              className={`flex items-center gap-3 rounded-md border p-3 ${
                r.affordable && !disabled ? "cursor-pointer" : "cursor-not-allowed"
              } ${r.affordable ? "" : "opacity-40"} ${selected === r.key ? "border-foreground" : "border-foreground/15"}`}
            >
              <input
                type="radio"
                name="pay-with"
                value={r.key}
                disabled={!r.affordable || disabled}
                checked={selected === r.key}
                onChange={() => onSelect(r.key)}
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
                {r.shortfall === "balance" && <span className="text-xs">Not enough balance</span>}
                {r.shortfall === "sol_fees" && <span className="text-xs">Not enough SOL for network fees</span>}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <CoinGeckoAttribution onchain={rows.some((r) => r.priceSource === "onchain")} />
    </div>
  );
}
