import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  BLOCKED_KINDS,
  BLOCKED_VENUES,
  extraCostBps,
  isBlockedVenue,
  PREFERRED_VENUES,
  routeByTier,
  routeHops,
  tierControls,
  TIER_LABELS,
  VENUE_KINDS,
  venueKind,
  withinMargin,
  type RoutingTier,
} from "./swap-routing.ts";

const MARGIN = 0.02; // MAX_OVERPAY in src/lib/server/pay.ts
const code = (p: string) =>
  readFileSync(new URL(`../${p}`, import.meta.url), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");

test("venue classification: Phantom's clean venues are preferred, concentrated liquidity, bins, order books and Perps are blocked", () => {
  assert.deepEqual([...PREFERRED_VENUES], ["Raydium", "Meteora DAMM v2", "1DEX", "BisonFi", "JupLend AMM"]);
  for (const v of PREFERRED_VENUES) {
    assert.ok(v in VENUE_KINDS, `${v} is an exact Jupiter label`);
    assert.equal(isBlockedVenue(v), false, v);
  }
  // Every venue Phantom blocked in testing, and the rest of their kinds.
  for (const v of ["Meteora DLMM", "Meteora DLMM Pro", "Saros DLMM", "Raydium CLMM", "Whirlpool", "Invariant", "PancakeSwap", "Byreal", "Perps", "OpenBook V2", "Manifest", "Deriverse", "Archer"]) {
    assert.equal(isBlockedVenue(v), true, v);
  }
  assert.deepEqual([...BLOCKED_KINDS], ["clmm", "bin", "orderbook", "perps"]);
  assert.deepEqual([...BLOCKED_VENUES].sort(), Object.keys(VENUE_KINDS).filter((l) => BLOCKED_KINDS.includes(VENUE_KINDS[l])).sort());
  assert.equal(venueKind("Meteora DAMM v2"), "constant-product");
  assert.equal(venueKind("A venue Jupiter adds next year"), null);
  assert.equal(isBlockedVenue("A venue Jupiter adds next year"), false);
});

test("tier controls: tier 1 preferred only, tier 2 everything but the blocked kinds, tier 3 nothing; one venue for the debug picker", () => {
  assert.deepEqual(tierControls(1), { dexes: "Raydium,Meteora DAMM v2,1DEX,BisonFi,JupLend AMM" });
  const t2 = tierControls(2);
  assert.equal(t2.dexes, undefined);
  assert.deepEqual(t2.excludeDexes!.split(",").sort(), [...BLOCKED_VENUES].sort());
  for (const v of ["Meteora DLMM", "Raydium CLMM", "Whirlpool", "Perps"]) assert.ok(t2.excludeDexes!.split(",").includes(v), v);
  assert.deepEqual(tierControls(3), {});
  assert.deepEqual(tierControls({ venue: "BisonFi" }), { dexes: "BisonFi" });
  assert.match(TIER_LABELS[3], /may warn in Phantom/);
  // Jupiter's client sends dexes, or else excludeDexes (never both: Jupiter rejects that).
  assert.match(code("lib/server/jupiter.ts"), /if \(p\.dexes\) query\.set\("dexes", p\.dexes\);\s*else if \(p\.excludeDexes\) query\.set\("excludeDexes", p\.excludeDexes\);/);
});

/** A fake Jupiter: the output each tier returns for the same input (null: no route), and the tiers asked. */
function fakeTiers(out: Partial<Record<RoutingTier, number | null>>) {
  const asked: RoutingTier[] = [];
  const quote = async (tier: RoutingTier) => {
    asked.push(tier);
    const o = out[tier];
    return o == null ? null : { outAmount: String(o), tier };
  };
  return { quote, asked };
}
const FAIR = 20_300n; // the input's market value in raw USDC

test("tiers: a normal payment is one quote, tier 1", async () => {
  const f = fakeTiers({ 1: 20_290, 2: 20_300, 3: 20_310 });
  const r = await routeByTier(f.quote, FAIR, MARGIN);
  assert.equal(r?.tier, 1);
  assert.deepEqual(f.asked, [1]);
  assert.deepEqual(r?.steps, [{ tier: 1, result: "used" }]);
});

test("tiers: tier 2 when tier 1 has no route, or costs the buyer more than the margin", async () => {
  const none = fakeTiers({ 1: null, 2: 20_280, 3: 20_310 });
  const r1 = await routeByTier(none.quote, FAIR, MARGIN);
  assert.equal(r1?.tier, 2);
  assert.deepEqual(none.asked, [1, 2]);

  // 19,800 * 1.02 = 20,196 < 20,300: more than 2% below the market value.
  const pricey = fakeTiers({ 1: 19_800, 2: 20_280 });
  const r2 = await routeByTier(pricey.quote, FAIR, MARGIN);
  assert.equal(r2?.tier, 2);
  assert.deepEqual(r2?.steps, [{ tier: 1, result: "costs_more" }, { tier: 2, result: "used" }]);
  // Exactly at the margin is accepted.
  assert.equal(withinMargin(10_000n, 10_200n, MARGIN), true);
  assert.equal(withinMargin(10_000n, 10_201n, MARGIN), false);
});

test("tiers: tier 3 (unrestricted, may warn) only when tiers 1 and 2 both fail", async () => {
  const f = fakeTiers({ 1: null, 2: null, 3: 20_310 });
  const r = await routeByTier(f.quote, FAIR, MARGIN);
  assert.equal(r?.tier, 3);
  assert.deepEqual(f.asked, [1, 2, 3]);
  assert.equal(await routeByTier(fakeTiers({}).quote, FAIR, MARGIN), null);
});

test("tiers: when the market price itself is off, the lowest tier within the margin of the best quote", async () => {
  // Every tier is more than 2% below a market value that is too high; tier 1 is close to the best.
  const f = fakeTiers({ 1: 19_000, 2: 19_100, 3: 19_200 });
  const r = await routeByTier(f.quote, FAIR, MARGIN);
  assert.equal(r?.tier, 1);
  assert.deepEqual(f.asked, [1, 2, 3]);
  assert.deepEqual(r?.steps.map((s) => s.result), ["used", "costs_more", "costs_more"]);
  // Tier 1 far below the best: tier 2.
  assert.equal((await routeByTier(fakeTiers({ 1: 15_000, 2: 19_100, 3: 19_200 }).quote, FAIR, MARGIN))?.tier, 2);
});

test("production routes by tier, one quote normally, and records tier and venues on the quote", () => {
  const pay = code("lib/server/pay.ts");
  assert.match(pay, /const routed = await routeByTier\(\(tier\) => quote\(tier, start\)\.catch\(noRouteToNull\), fairOut, MAX_OVERPAY\);/);
  // Sizing stays in the chosen tier, and the delivered USDC still covers the amount due.
  assert.match(pay, /await sizeQuote\(\(amount\) => quote\(routed\.tier, amount\), start, usdcDueRaw, routed\.quote\)/);
  assert.match(pay, /minOut >= usdcDueRaw && minOut <= usdcDueRaw \+ \(usdcDueRaw \* BigInt\(Math\.round\(MAX_OVERPAY \* 10_000\)\)\) \/ 10_000n/);
  // The 1032-byte safety cap stays.
  assert.match(pay, /if \(withinSafeSize\(b\.bytes\)\) \{/);
  // Checkout passes no routing, so it gets the tiers.
  assert.match(pay, /routing = \{ tiers: "auto" \},/);
  assert.match(pay, /await buildPaymentTransaction\(\{ mint, payer, usdDue, usdcDueRaw, refId \}\)/);
  assert.match(pay, /tier,\s*tierLabel:[^\n]+\s*mayWarnInPhantom: tier === 3 \|\| hops\.some\(\(h\) => isBlockedVenue\(h\.label\)\),/);
  assert.match(pay, /tier=\$\{route\.tier\} \(\$\{route\.tierLabel\}\) venues=\$\{route\.venues\.join\("\+"\)\}/);
  // No size selection, no step-down, no lookup table of Slice's own.
  assert.doesNotMatch(pay, /rankCandidates|nextMaxBytes|REFERENCE_MAX_BYTES|sliceLookupTable/);
});

test("route hops from a Jupiter routePlan; cost in basis points", () => {
  const hops = routeHops([
    { percent: 100, bps: 10_000, swapInfo: { label: "Raydium", ammKey: "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2", inputMint: "So1", outputMint: "EPj" } },
  ]);
  assert.deepEqual(hops, [{ label: "Raydium", pool: "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2", inputMint: "So1", outputMint: "EPj", percent: 100 }]);
  assert.equal(routeHops([{ bps: 5_279, swapInfo: { label: "Meteora DAMM v2" } }])[0].percent, 52.79);
  assert.equal(extraCostBps(10_000n, 10_050n), 50);
  assert.equal(extraCostBps(10_100n, 10_000n), -99); // cheaper: -99.0099, to 0.01 bps
});
