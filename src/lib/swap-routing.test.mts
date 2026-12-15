import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  allHopsAllowed,
  chooseRouting,
  CONSERVATIVE_DEXES,
  CONSERVATIVE_MAX_ACCOUNTS,
  extraCostBps,
  firstRoutedQuote,
  routeControls,
  routeHops,
  type RoutingMode,
} from "./swap-routing.ts";

const MARGIN = 0.02; // MAX_OVERPAY in src/lib/server/pay.ts
const code = (p: string) =>
  readFileSync(new URL(`../${p}`, import.meta.url), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");

test("the allow-list holds established public AMMs only, by Jupiter's exact labels", () => {
  assert.deepEqual([...CONSERVATIVE_DEXES], ["Whirlpool", "Raydium CLMM", "Raydium CP", "Raydium", "Meteora DLMM", "Meteora DAMM v2", "Meteora"]);
  for (const excluded of ["Perps", "JupLend AMM", "Jupiter Lend Earn", "HumidiFi", "SolFi V2", "TesseraV", "ZeroFi", "BisonFi", "GoonFi V2", "Obsidian", "JupiterRfqV2"]) {
    assert.ok(!(CONSERVATIVE_DEXES as readonly string[]).includes(excluded), excluded);
  }
  assert.ok(CONSERVATIVE_MAX_ACCOUNTS >= 1 && CONSERVATIVE_MAX_ACCOUNTS <= 32);
});

test("route controls: the allow-list and account cap for conservative, nothing for unrestricted", () => {
  assert.deepEqual(routeControls("conservative"), {
    dexes: "Whirlpool,Raydium CLMM,Raydium CP,Raydium,Meteora DLMM,Meteora DAMM v2,Meteora",
    maxAccounts: CONSERVATIVE_MAX_ACCOUNTS,
  });
  assert.deepEqual(routeControls("unrestricted"), {});
  // Only parameters Jupiter's /build documents, and never both dexes and excludeDexes.
  const jupiter = code("lib/server/jupiter.ts");
  assert.match(jupiter, /query\.set\("dexes", p\.dexes\)/);
  assert.match(jupiter, /query\.set\("maxAccounts", String\(p\.maxAccounts\)\)/);
  assert.doesNotMatch(jupiter, /excludeDexes|onlyDirectRoutes/);
});

test("routing choice: conservative when it is within the overpay margin", () => {
  // Same output: no extra cost.
  assert.deepEqual(chooseRouting(20_500n, 20_500n, MARGIN), { mode: "conservative", reason: "conservative", extraCostBps: 0 });
  // 1.5% worse: still within 2%.
  const c = chooseRouting(10_000n, 10_150n, MARGIN);
  assert.equal(c.mode, "conservative");
  assert.equal(c.extraCostBps, 150);
  // Exactly at the margin is allowed.
  assert.equal(chooseRouting(10_000n, 10_200n, MARGIN).mode, "conservative");
  // Conservative better than unrestricted: negative extra cost.
  assert.equal(chooseRouting(10_100n, 10_000n, MARGIN).extraCostBps, -99); // -99.0099, to 0.01 bps
});

test("routing choice: falls back to unrestricted when there is no conservative route or it costs more than the margin", () => {
  assert.deepEqual(chooseRouting(null, 20_000n, MARGIN), { mode: "unrestricted", reason: "no_conservative_route", extraCostBps: null });
  assert.deepEqual(chooseRouting(0n, 20_000n, MARGIN), { mode: "unrestricted", reason: "no_conservative_route", extraCostBps: null });
  const worse = chooseRouting(10_000n, 10_201n, MARGIN);
  assert.equal(worse.mode, "unrestricted");
  assert.equal(worse.reason, "conservative_costs_more");
  assert.equal(worse.extraCostBps, 201);
  // Unrestricted missing but conservative present: conservative.
  assert.equal(chooseRouting(10_000n, null, MARGIN).mode, "conservative");
  assert.equal(extraCostBps(10_000n, 10_050n), 50);
});

/** A fake Jupiter: what each routing returns for the same input, and the order it was asked in. */
function fakeQuotes(out: Partial<Record<RoutingMode, string | null>>) {
  const asked: RoutingMode[] = [];
  const quote = async (mode: RoutingMode) => {
    asked.push(mode);
    const o = out[mode];
    return o == null ? null : { outAmount: o, mode };
  };
  return { quote, asked };
}

test("first quote: the conservative quote is used when it is within the margin", async () => {
  const f = fakeQuotes({ conservative: "20489", unrestricted: "20490" });
  const r = await firstRoutedQuote(f.quote, MARGIN);
  assert.deepEqual(f.asked, ["conservative", "unrestricted"]);
  assert.equal(r?.first.mode, "conservative");
  assert.equal(r?.choice.reason, "conservative");
});

test("first quote: falls back to the unrestricted quote (no allow-list route, or too expensive)", async () => {
  const none = await firstRoutedQuote(fakeQuotes({ conservative: null, unrestricted: "20490" }).quote, MARGIN);
  assert.equal(none?.first.mode, "unrestricted");
  assert.equal(none?.choice.reason, "no_conservative_route");

  const pricey = await firstRoutedQuote(fakeQuotes({ conservative: "19000", unrestricted: "20490" }).quote, MARGIN);
  assert.equal(pricey?.first.mode, "unrestricted");
  assert.equal(pricey?.choice.reason, "conservative_costs_more");

  assert.equal(await firstRoutedQuote(fakeQuotes({ conservative: null, unrestricted: null }).quote, MARGIN), null);
});

test("production sizing uses the routed first quote, keeps the overpay check, and falls back when resizing loses the route", () => {
  const pay = code("lib/server/pay.ts");
  assert.match(pay, /firstRoutedQuote\(\(mode\) => quote\(mode, start\)\.catch\(noRouteToNull\), MAX_OVERPAY\)/);
  assert.match(pay, /if \(!routed\) throw new JupiterError\("No route for this token", "no_route"\)/);
  assert.match(pay, /if \(minOut >= usdcDueRaw && minOut <= ceiling\) return build;/);
  assert.match(pay, /noRouteToNull\(e\);\s*return \{ build: await sizeFrom\("unrestricted", null\), routing: \{ mode: "unrestricted", reason: "no_conservative_route"/);
  // Checkout passes no routing, so it gets "auto": conservative with fallback.
  assert.match(pay, /routing = "auto",/);
  assert.match(pay, /await buildPaymentTransaction\(\{ mint, payer, usdDue, usdcDueRaw, refId \}\)/);
  // The mode is recorded on the quote's route.
  assert.match(pay, /routing: attempt\.routing\.mode,\s*routingReason: attempt\.routing\.reason,/);
});

test("route hops from a Jupiter routePlan; allow-list check", () => {
  const hops = routeHops([
    { percent: 100, bps: 10_000, swapInfo: { label: "Raydium CLMM", ammKey: "8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj", inputMint: "So1", outputMint: "EPj" } },
  ]);
  assert.deepEqual(hops, [{ label: "Raydium CLMM", pool: "8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj", inputMint: "So1", outputMint: "EPj", percent: 100 }]);
  assert.equal(allHopsAllowed(hops), true);
  assert.equal(routeHops([{ bps: 5_279, swapInfo: { label: "Meteora DLMM" } }])[0].percent, 52.79);
  assert.equal(allHopsAllowed(routeHops([{ swapInfo: { label: "Whirlpool" } }, { swapInfo: { label: "Perps" } }])), false);
  assert.equal(allHopsAllowed([]), false);
});
