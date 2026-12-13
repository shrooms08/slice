"use client";

import { formatMoney, formatTokenAmount } from "@/lib/format";
import { CoinGeckoAttribution } from "@/components/CoinGeckoAttribution";
import { TokenIcon } from "@/components/ui/TokenIcon";
import type { Charge, PayRow } from "./rows";

type Props = {
  rows: PayRow[];
  suggested: string | null;
  selected: string | null;
  onSelect: (key: string) => void;
  disabled: boolean;
  /** What each row's cost is worth, shown as "≈ $80.00". */
  charge?: Charge;
};

export function change24h(pct: number | null): string {
  if (pct == null || !Number.isFinite(pct)) return "–";
  if (Math.abs(pct) < 0.05) return "0.0%";
  return `${pct > 0 ? "▲" : "▼"} ${Math.abs(pct).toFixed(1)}%`;
}

/** Token amounts for lists, as the design shows them: "48.20M", "1,820.00", "12.4810". */
export function formatTokenShort(value: number): string {
  if (!Number.isFinite(value)) return "–";
  if (value >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (value >= 1000) return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return formatTokenAmount(value);
}

/** "Pay with" token list: rows of at least 72px that never truncate. */
export function PayWithList({ rows, suggested, selected, onSelect, disabled, charge }: Props) {
  return (
    <div className="flex flex-col gap-3">
      <ul className="pay-with-list token-list" role="radiogroup" aria-label="Pay with">
        {rows.map((r) => (
          <li key={r.key}>
            <label className="token-row" data-selected={selected === r.key} data-disabled={!r.affordable || disabled}>
              <input
                type="radio"
                name="pay-with"
                value={r.key}
                disabled={!r.affordable || disabled}
                checked={selected === r.key}
                onChange={() => onSelect(r.key)}
                className="sr-only"
              />
              <span className="radio" aria-hidden />
              <TokenIcon src={r.icon ?? null} symbol={r.symbol} size={28} className="token-row-icon" />
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="token-name">{r.name}</span>
                  <span className="token-ticker">{r.symbol}</span>
                  {r.key === suggested && <span className="tag">Suggested</span>}
                </span>
                <span className="token-meta tnum">
                  {/* The dot travels with the change, so a wrap never leaves it at a line start. */}
                  <span className="whitespace-nowrap">{formatTokenShort(r.balance)} {r.symbol}</span>{" "}
                  <span className="whitespace-nowrap">· {change24h(r.change24hPct)}</span>
                </span>
              </span>
              <span className="token-row-right flex flex-col items-end gap-1 text-right">
                <span className="token-cost">
                  {formatTokenShort(r.cost)} {r.symbol}
                </span>
                {r.shortfall === "balance" && <span className="token-meta token-shortfall">Not enough balance</span>}
                {r.shortfall === "sol_fees" && <span className="token-meta token-shortfall">Not enough SOL for network fees</span>}
                {!r.shortfall && charge && <span className="token-meta tnum">≈ {formatMoney(charge.value, charge.currency, { cents: true })}</span>}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <CoinGeckoAttribution onchain={rows.some((r) => r.priceSource === "onchain")} />
    </div>
  );
}
