#!/usr/bin/env node
// Catalogue discovery. READ-ONLY: CoinGecko and Bitrefill GETs plus Solana account reads.
// No invoices, no orders, no transactions. Keys come from .env and are never printed.
//   npm run catalogue:discover            (prints the candidate table)
//   npm run catalogue:discover -- --json  (also writes the full results to $TMPDIR)
//
// 1. CoinGecko: tokenized stocks with a Solana mint, from the documented category endpoints
//    (/coins/categories/list -> the xStocks and Backpack Securities categories ->
//    /coins/markets?category=...), with mints from /coins/list?include_platform=true.
// 2. For each company with a consumer brand of its own (OWNED_BRANDS below), Bitrefill
//    /products/search and /products/{id}: in stock, fixed denominations, USD or EUR,
//    region preferred Germany > another eurozone country > US.
// 3. CoinGecko /simple/price (current price) and onchain pool reserves >= $1,000
//    (the app's method: /onchain/simple/networks/solana/token_price, total_reserve_in_usd).
// 4. Solana mainnet: the mint exists; token program, decimals and Token-2022 scaled UI
//    multiplier via the app's own readMint().
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PublicKey } from "@solana/web3.js";
import { readMint, TOKEN_2022_PROGRAM_ID } from "../src/lib/orders/onchain.ts";
import { connection, loadEnv, requireEnv } from "./lib/common.mjs";

loadEnv();
requireEnv(["COINGECKO_API_KEY", "BITREFILL_API_KEY"]);
const CG = "https://pro-api.coingecko.com/api/v3";
const BR = "https://api.bitrefill.com/v2";
const MIN_POOL_RESERVE_USD = 1_000; // same floor as src/lib/server/coingecko.ts
const CATEGORIES = [/xstocks/i, /backpack.?securities/i];
const EUROZONE = ["DE", "AT", "BE", "CY", "EE", "ES", "FI", "FR", "GR", "HR", "IE", "IT", "LT", "LU", "LV", "MT", "NL", "PT", "SI", "SK", "EU"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function cg(path) {
  const res = await fetch(CG + path, { headers: { Accept: "application/json", "x-cg-pro-api-key": process.env.COINGECKO_API_KEY } });
  if (!res.ok) throw new Error(`CoinGecko ${path.split("?")[0]} answered ${res.status}`);
  return res.json();
}
let lastBr = 0;
async function br(path) {
  // Bitrefill allows 60 product requests a minute: pace them.
  const wait = lastBr + 1_100 - Date.now();
  if (wait > 0) await sleep(wait);
  lastBr = Date.now();
  const res = await fetch(BR + path, { headers: { Accept: "application/json", Authorization: `Bearer ${process.env.BITREFILL_API_KEY}` } });
  if (!res.ok) return { error: `Bitrefill ${path.split("?")[0]} answered ${res.status}` };
  return res.json();
}

/**
 * Check (a): consumer brands each company owns, keyed by ticker. Only the company itself or a
 * brand it owns; no loose associations (payment networks, retailers that merely sell a product,
 * licensing partners). `reason` is printed in the table.
 */
const OWNED_BRANDS = {
  TTWO: { id: "gta-6", brand: "Xbox", match: /^xbox/i, q: "xbox", reason: "existing item: GTA 6 is a Take-Two game, sold as an Xbox card", category: "Gaming", keepRegion: "US" },
  MSFT: { id: "xbox-credit", name: "Xbox credit", brand: "Xbox", match: /^xbox/i, q: "xbox", reason: "Xbox is Microsoft's own brand", category: "Gaming", keepRegion: "US" },
  NFLX: { id: "netflix", brand: "Netflix", match: /^netflix/i, q: "netflix", reason: "existing item: Netflix is the company itself", category: "Streaming" },
  AAPL: { id: "apple", brand: "Apple", match: /^apple/i, q: "apple", reason: "existing item: Apple is the company itself", category: "Shopping" },
  AMZN: { id: "amazon", brand: "Amazon", match: /^amazon/i, q: "amazon", reason: "existing item: Amazon is the company itself", category: "Shopping" },
  GOOGL: { id: "google-play", brand: "Google Play", match: /^google play/i, q: "google play", reason: "existing item: Google Play is owned by Alphabet", category: "Other" },
  MCD: { id: "mcdonalds", name: "McDonald's", brand: "McDonald's", match: /^mcdonald/i, q: "mcdonalds", reason: "McDonald's is the company itself", category: "Food and drink" },
  // GameStop sold GameStop Italy to Cidiverte in Nov 2024 (stores now GameLife), so only the US card counts.
  GME: { id: "gamestop", name: "GameStop", brand: "GameStop", match: /^gamestop/i, q: "gamestop", reason: "GameStop is the company itself (US chain; GameStop Italy was sold in 2024)", category: "Gaming", keepRegion: "US" },
  KO: { id: "coca-cola", name: "Coca-Cola", brand: "Coca-Cola", match: /^coca.?cola/i, q: "coca cola", reason: "Coca-Cola is the company itself", category: "Food and drink" },
  JMKE: { id: "jersey-mikes", name: "Jersey Mike's", brand: "Jersey Mike's", match: /^jersey mike/i, q: "jersey mike", reason: "Jersey Mike's Subs is the company itself", category: "Food and drink" },
  UBER: { id: "uber", name: "Uber", brand: "Uber", match: /^uber/i, q: "uber", reason: "Uber and Uber Eats are the company's own brands", category: "Travel" },
  WMT: { id: "walmart", name: "Walmart", brand: "Walmart", match: /^walmart/i, q: "walmart", reason: "Walmart is the company itself", category: "Shopping" },
  HD: { id: "home-depot", name: "The Home Depot", brand: "The Home Depot", match: /home depot/i, q: "home depot", reason: "The Home Depot is the company itself", category: "Shopping" },
  RBLX: { id: "roblox", name: "Roblox", brand: "Roblox", match: /^roblox/i, q: "roblox", reason: "Roblox is the company itself", category: "Gaming" },
  WEN: { id: "wendys", name: "Wendy's", brand: "Wendy's", match: /^wendy/i, q: "wendys", reason: "Wendy's is the company itself", category: "Food and drink" },
  SHEIN: { id: "shein", name: "SHEIN", brand: "SHEIN", match: /^shein/i, q: "shein", reason: "SHEIN is the company itself", category: "Shopping" },
  CMCSA: { id: "peacock", name: "Peacock", brand: "Peacock", match: /^peacock/i, q: "peacock", reason: "Peacock is owned by Comcast (NBCUniversal)", category: "Streaming" },
  META: { id: "meta-quest", name: "Meta Quest", brand: "Meta Quest", match: /^(meta quest|oculus)/i, q: "meta quest", reason: "Meta Quest is Meta's own brand", category: "Gaming" },
  ADBE: { id: "adobe", name: "Adobe", brand: "Adobe", match: /^adobe/i, q: "adobe", reason: "Adobe is the company itself", category: "Other" },
  NKE: { id: "nike", name: "Nike", brand: "Nike", match: /^nike/i, q: "nike", reason: "Nike is the company itself", category: "Shopping" },
  COST: { id: "costco", name: "Costco", brand: "Costco", match: /^costco/i, q: "costco", reason: "Costco is the company itself", category: "Shopping" },
  LULU: { id: "lululemon", name: "lululemon", brand: "lululemon", match: /^lululemon/i, q: "lululemon", reason: "lululemon is the company itself", category: "Shopping" },
  AMC: { id: "amc-theatres", name: "AMC Theatres", brand: "AMC Theatres", match: /^amc/i, q: "amc theatres", reason: "AMC Theatres is the company itself", category: "Other" },
  DKNG: { id: "draftkings", name: "DraftKings", brand: "DraftKings", match: /^draftkings/i, q: "draftkings", reason: "DraftKings is the company itself", category: "Gaming" },
  DNUT: { id: "krispy-kreme", name: "Krispy Kreme", brand: "Krispy Kreme", match: /^krispy kreme/i, q: "krispy kreme", reason: "Krispy Kreme is the company itself", category: "Food and drink" },
  FLWS: { id: "1-800-flowers", name: "1-800-Flowers", brand: "1-800-Flowers", match: /^1.?800.?flowers/i, q: "1-800-flowers", reason: "1-800-Flowers.com is the company itself", category: "Shopping" },
  MGM: { id: "mgm-resorts", name: "MGM Resorts", brand: "MGM Resorts", match: /^mgm/i, q: "mgm resorts", reason: "MGM Resorts is the company itself", category: "Travel" },
  HTZ: { id: "hertz", name: "Hertz", brand: "Hertz", match: /^hertz/i, q: "hertz", reason: "Hertz is the company itself", category: "Travel" },
  LUV: { id: "southwest", name: "Southwest Airlines", brand: "Southwest Airlines", match: /^southwest/i, q: "southwest airlines", reason: "Southwest Airlines is the company itself", category: "Travel" },
  DELL: { id: "dell", name: "Dell", brand: "Dell", match: /^dell/i, q: "dell", reason: "Dell is the company itself", category: "Shopping" },
  GPRO: { id: "gopro", name: "GoPro", brand: "GoPro", match: /^gopro/i, q: "gopro", reason: "GoPro is the company itself", category: "Shopping" },
  BABA: { id: "aliexpress", name: "AliExpress", brand: "AliExpress", match: /^aliexpress/i, q: "aliexpress", reason: "AliExpress is owned by Alibaba", category: "Shopping" },
};

/** "AAPLx" -> "AAPL", "MSFTX" -> "MSFT", "BRK.BX" -> "BRK.B"; Backpack symbols are plain tickers. */
const tickerOf = (symbol, category) => (category.includes("xstock") ? symbol.toUpperCase().replace(/X$/, "") : symbol.toUpperCase());

async function main() {
  // ---------- 1. tokenized stocks with a Solana mint ----------
  const cats = (await cg("/coins/categories/list")).filter((c) => CATEGORIES.some((re) => re.test(c.category_id) || re.test(c.name)));
  console.log(`CoinGecko categories: ${cats.map((c) => c.category_id).join(", ")}`);
  const coins = new Map();
  for (const cat of cats) {
    for (let page = 1; page <= 4; page++) {
      const rows = await cg(`/coins/markets?vs_currency=usd&category=${cat.category_id}&per_page=250&page=${page}`);
      for (const r of rows) if (!/^wrapped /i.test(r.name)) coins.set(r.id, { id: r.id, symbol: r.symbol, name: r.name, category: cat.category_id });
      if (rows.length < 250) break;
    }
  }
  const list = await cg("/coins/list?include_platform=true");
  const solMint = new Map(list.filter((c) => c.platforms?.solana).map((c) => [c.id, c.platforms.solana]));
  const stocks = [...coins.values()].filter((c) => solMint.has(c.id)).map((c) => ({ ...c, mint: solMint.get(c.id), ticker: tickerOf(c.symbol, c.category) }));
  console.log(`Tokenized stocks with a Solana mint: ${stocks.length}`);

  // One token per company: pick per ticker later, after liquidity is known.
  const candidates = stocks.filter((s) => OWNED_BRANDS[s.ticker]);
  const noBrand = [...new Set(stocks.filter((s) => !OWNED_BRANDS[s.ticker]).map((s) => s.ticker))].sort();

  // ---------- 3. prices and onchain liquidity ----------
  const ids = [...new Set(candidates.map((c) => c.id))];
  const prices = {};
  for (let i = 0; i < ids.length; i += 100) Object.assign(prices, await cg(`/simple/price?ids=${ids.slice(i, i + 100).join(",")}&vs_currencies=usd`));
  const reserves = {};
  const mints = [...new Set(candidates.map((c) => c.mint))];
  for (let i = 0; i < mints.length; i += 30) {
    const batch = mints.slice(i, i + 30);
    const j = await cg(`/onchain/simple/networks/solana/token_price/${batch.join(",")}?include_total_reserve_in_usd=true`);
    const a = j?.data?.attributes ?? {};
    for (const m of batch) {
      const key = Object.keys(a.total_reserve_in_usd ?? {}).find((k) => k.toLowerCase() === m.toLowerCase());
      reserves[m] = key ? Number(a.total_reserve_in_usd[key]) : 0;
    }
  }

  // ---------- 4. mints on Solana mainnet ----------
  const conn = connection();
  const mintInfo = {};
  for (const m of mints) {
    try {
      const s = await readMint(conn, new PublicKey(m));
      mintInfo[m] = { program: s.tokenProgram.equals(TOKEN_2022_PROGRAM_ID) ? "token-2022" : "token", decimals: s.decimals, uiMultiplier: s.uiMultiplier };
    } catch (e) {
      mintInfo[m] = { error: e instanceof Error ? e.message.slice(0, 80) : String(e) };
    }
  }

  // One token per company: the most liquid of its tokens (xStocks vs Backpack).
  const byTicker = new Map();
  for (const c of candidates) {
    const best = byTicker.get(c.ticker);
    if (!best || (reserves[c.mint] ?? 0) > (reserves[best.mint] ?? 0)) byTicker.set(c.ticker, c);
  }
  // Existing items keep their exact tokens.
  const EXISTING = { TTWO: "take-two-interactive-software-backpack-securities", NFLX: "netflix-xstock", AAPL: "apple-xstock", AMZN: "amazon-xstock", GOOGL: "alphabet-xstock" };
  for (const [t, id] of Object.entries(EXISTING)) {
    const c = candidates.find((x) => x.id === id);
    if (c) byTicker.set(t, c);
  }

  // ---------- 2. Bitrefill products ----------
  const rows = [];
  for (const [ticker, c] of [...byTicker.entries()].sort()) {
    const b = OWNED_BRANDS[ticker];
    const row = { ticker, itemId: b.id, name: b.name ?? b.brand, brand: b.brand, reason: b.reason, category: b.category, coinId: c.id, symbol: c.symbol, mint: c.mint, liquidity: reserves[c.mint] ?? 0, price: prices[c.id]?.usd ?? null, mintInfo: mintInfo[c.mint] };
    const search = await br(`/products/search?q=${encodeURIComponent(b.q)}&limit=50`);
    const products = (search.data ?? []).filter((p) => b.match.test(p.name ?? "") && !/test/i.test(p.id));
    const usable = products.filter((p) => p.in_stock && ["USD", "EUR"].includes(p.currency) && Array.isArray(p.packages) && p.packages.length > 0);
    const rank = (p) => {
      if (b.keepRegion) return (p.country_code ?? "") === b.keepRegion ? 0 : 9;
      const cc = p.country_code ?? "";
      return cc === "DE" ? 0 : EUROZONE.includes(cc) ? 1 : cc === "US" ? 2 : 9;
    };
    usable.sort((x, y) => rank(x) - rank(y) || x.name.length - y.name.length);
    const pick = usable.find((p) => rank(p) < 9);
    row.found = products.map((p) => `${p.id}[${p.country_code}/${p.currency}${p.in_stock ? "" : "/out"}]`).slice(0, 6).join(" ");
    if (pick) {
      row.productId = pick.id;
      row.region = pick.country_name || pick.country_code;
      row.countryCode = pick.country_code;
      row.currency = pick.currency;
      row.packages = pick.packages.map((p) => Number(p.value)).filter((v) => Number.isFinite(v) && v > 0).sort((x, y) => x - y);
      row.productName = pick.name;
    }
    // Checks, in order: (a) owned brand is in the table; (b) product; (c) price; (d) liquidity; (e) mint.
    row.fail = !pick
      ? products.length
        ? "b: no in-stock fixed-denomination USD/EUR card in Germany, the eurozone or the US"
        : `b: no ${b.brand} card on Bitrefill`
      : !row.price
        ? "c: no current CoinGecko price"
        : row.liquidity < MIN_POOL_RESERVE_USD
          ? `d: pool liquidity $${Math.round(row.liquidity)} < $1,000`
          : row.mintInfo?.error
            ? `e: mint not readable on mainnet (${row.mintInfo.error})`
            : null;
    rows.push(row);
  }

  // ---------- table ----------
  const pad = (s, n) => String(s ?? "").slice(0, n).padEnd(n);
  console.log(`\n${pad("brand", 20)} ${pad("region", 14)} ${pad("coin id", 52)} ${pad("liquidity", 12)} result`);
  for (const r of rows.sort((x, y) => (x.fail ? 1 : 0) - (y.fail ? 1 : 0) || y.liquidity - x.liquidity)) {
    console.log(`${pad(r.name, 20)} ${pad(r.region ?? "-", 14)} ${pad(r.coinId, 52)} ${pad("$" + Math.round(r.liquidity).toLocaleString("en-US"), 12)} ${r.fail ? "FAIL " + r.fail : "PASS"}`);
  }
  console.log(`\nCheck (a) failed for ${noBrand.length} other tokenized stocks: no consumer gift-card brand of their own:\n  ${noBrand.join(" ")}`);
  const passing = rows.filter((r) => !r.fail);
  console.log(`\n${passing.length} of ${rows.length} pairings pass every check.`);

  if (process.argv.includes("--json")) {
    const file = join(tmpdir(), "slice-catalogue-candidates.json");
    writeFileSync(file, JSON.stringify({ rows, noBrand }, null, 2));
    console.log(`Full results: ${file}`);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
