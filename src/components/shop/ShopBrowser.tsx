"use client";

import { useId, useMemo, useState } from "react";
import { CATALOGUE, CATEGORIES, type Category } from "@/lib/catalogue";
import { displayRate } from "@/lib/rate-display";
import { usePoolStatus } from "@/components/ui/poolStatus";
import { ShopTicket, tileBrand } from "./ShopTicket";

type Filter = Category | "All";

/** Lower-cased text a search matches against: name, card brand, company, ticker, region, category. */
function haystack(item: (typeof CATALOGUE)[number]): string {
  return [item.name, tileBrand(item), item.cardLabel, item.stock.company, item.stock.symbol, item.region, item.category]
    .join(" ")
    .toLowerCase();
}

/** Every catalogue item in the ticket grid, with category chips and a search box. */
export function ShopBrowser() {
  const [filter, setFilter] = useState<Filter>("All");
  const [query, setQuery] = useState("");
  const [byRate, setByRate] = useState(false);
  const pool = usePoolStatus();
  // The rate each tile shows right now (base rate where the boost is paused).
  const shown = (id: string) => displayRate(id, pool && pool !== "unavailable" ? pool.boostCovered?.[id] : undefined).rate;
  const searchId = useId();
  const chips = useMemo<Filter[]>(() => ["All", ...CATEGORIES.filter((c) => CATALOGUE.some((i) => i.category === c))], []);
  const q = query.trim().toLowerCase();
  const matching = CATALOGUE.filter((i) => (filter === "All" || i.category === filter) && (!q || haystack(i).includes(q)));
  // Highest rate first; catalogue order within a rate (Array.prototype.sort is stable).
  const items = byRate ? [...matching].sort((a, b) => shown(b.id) - shown(a.id)) : matching;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-4 min-[900px]:flex-row min-[900px]:items-center min-[900px]:justify-between">
        <div className="chip-row">
          <button type="button" className="chip chip-sm" aria-pressed={byRate} data-selected={byRate} onClick={() => setByRate((v) => !v)}>
            Highest rate
          </button>
          <span className="chip-divider" aria-hidden />
          <div className="contents" role="radiogroup" aria-label="Category">
            {chips.map((c) => (
              <label key={c} className="chip chip-sm" data-selected={c === filter}>
                <input type="radio" name="shop-category" value={c} checked={c === filter} onChange={() => setFilter(c)} className="sr-only" />
                {c}
              </label>
            ))}
          </div>
        </div>
        <div className="search">
          <label htmlFor={searchId} className="sr-only">
            Search cards
          </label>
          <svg aria-hidden viewBox="0 0 20 20" width="18" height="18" className="search-icon">
            <circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
            <path d="M13 13L17 17" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
          <input
            id={searchId}
            type="search"
            placeholder="Search cards or stocks"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
      </div>
      <p className="label-dark" aria-live="polite">
        {items.length === 1 ? "1 card" : `${items.length} cards`}
        {filter !== "All" ? ` in ${filter}` : ""}
        {q ? ` matching “${query.trim()}”` : ""}
        {byRate ? ", highest rate first" : ""}
      </p>
      {items.length > 0 ? (
        <div className="grid gap-5 min-[720px]:grid-cols-2 min-[1024px]:grid-cols-3">
          {items.map((item) => (
            <ShopTicket key={item.id} item={item} fill />
          ))}
        </div>
      ) : (
        <div className="flex flex-col items-start gap-3">
          <p className="body-dark">No cards match. Try a brand, a stock ticker or a country.</p>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            style={{ color: "var(--off-white)" }}
            onClick={() => {
              setQuery("");
              setFilter("All");
            }}
          >
            Show all cards
          </button>
        </div>
      )}
    </div>
  );
}
