"use client";

import type { Currency } from "@/lib/catalogue";
import { formatMoney } from "@/lib/format";

type Props = {
  packages: readonly number[];
  currency: Currency;
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
};

export function PackagePicker({ packages, currency, value, onChange, disabled = false }: Props) {
  return (
    <fieldset className="package-picker flex flex-col gap-2" disabled={disabled}>
      <legend className="mb-2 text-lg font-semibold">Choose an amount</legend>
      <div className="flex flex-wrap gap-2">
        {packages.map((p) => (
          <label
            key={p}
            className={`cursor-pointer rounded-md border px-4 py-2 has-[:focus-visible]:ring-2 ${p === value ? "border-foreground" : "border-foreground/20"}`}
          >
            <input
              type="radio"
              name="package"
              value={p}
              checked={p === value}
              onChange={() => onChange(p)}
              className="sr-only"
            />
            {formatMoney(p, currency)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
