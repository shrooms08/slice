import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  allHopsAllowed,
  CONSERVATIVE_DEXES,
  CONSERVATIVE_MAX_ACCOUNTS,
  extraCostBps,
  FIRST_MAX_BYTES,
  MIN_MAX_BYTES,
  nextMaxBytes,
  rankCandidates,
  REFERENCE_MAX_BYTES,
  routeControls,
  routeHops,
  TARGET_TX_BYTES,
  type Candidate,
} from "./swap-routing.ts";
import { extraTableSaving, SLICE_TABLE_FIXED_ADDRESSES, sliceTableAddresses } from "./slice-lookup-table.ts";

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

const cand = (mode: Candidate["mode"], maxBytes: number, out: number, bytes: number): Candidate => ({ mode, maxBytes, outAmount: BigInt(out), bytes });

test("candidates: the smallest within the target wins, whatever its routing", () => {
  const ranked = rankCandidates(
    [cand("conservative", 600, 20_500, 668), cand("unrestricted", 600, 20_500, 640), cand("unrestricted", 900, 20_510, 760)],
    TARGET_TX_BYTES,
    MARGIN,
  );
  assert.deepEqual(ranked.map((c) => [c.mode, c.bytes, c.withinTarget]), [
    ["unrestricted", 640, true],
    ["conservative", 668, false],
    ["unrestricted", 760, false],
  ]);
  // Cost against the cheapest candidate (20,510 out), in basis points.
  assert.equal(ranked[0].extraCostBps, 4.87);
  assert.equal(ranked[2].extraCostBps, 0);
  assert.equal(extraCostBps(10_000n, 10_050n), 50);
  assert.equal(extraCostBps(10_100n, 10_000n), -99); // cheaper: -99.0099, to 0.01 bps
});

test("candidates: routing mode only breaks a size tie, then the larger output", () => {
  const ranked = rankCandidates([cand("unrestricted", 600, 20_600, 602), cand("conservative", 600, 20_500, 602), cand("conservative", 560, 20_550, 602)], TARGET_TX_BYTES, MARGIN);
  assert.deepEqual(ranked.map((c) => [c.mode, c.maxBytes]), [["conservative", 560], ["conservative", 600], ["unrestricted", 600]]);
});

test("candidates: one costing more than the overpay margin over the cheapest is never used, however small", () => {
  // 19,000 vs 20,000: the buyer would pay 5.26% more input.
  const ranked = rankCandidates([cand("unrestricted", 600, 19_000, 560), cand("conservative", 900, 20_000, 702)], TARGET_TX_BYTES, MARGIN);
  assert.deepEqual(ranked.map((c) => c.bytes), [702]);
  // Exactly at the margin is allowed.
  assert.equal(rankCandidates([cand("unrestricted", 600, 10_000, 560), cand("conservative", 900, 10_200, 702)], TARGET_TX_BYTES, MARGIN)[0].bytes, 560);
  assert.deepEqual(rankCandidates([], TARGET_TX_BYTES, MARGIN), []);
});

test("candidates: when none reaches the target, the smallest is used and recorded as over target", () => {
  const ranked = rankCandidates([cand("conservative", 600, 20_500, 668), cand("unrestricted", 590, 20_500, 660), cand("unrestricted", 900, 20_500, 702)], TARGET_TX_BYTES, MARGIN);
  assert.equal(ranked[0].bytes, 660);
  assert.equal(ranked[0].withinTarget, false);
  assert.ok(ranked.every((c) => !c.withinTarget));
});

test("maxBytes steps down by what the smallest candidate is over the target, and stops at the floor", () => {
  assert.equal(TARGET_TX_BYTES, 650);
  assert.ok(FIRST_MAX_BYTES < REFERENCE_MAX_BYTES);
  assert.equal(nextMaxBytes(600, 668, 650), 580); // 18 over: down 18, to the step of 10
  assert.equal(nextMaxBytes(600, 655, 650), 590); // at least 10
  assert.equal(nextMaxBytes(600, 640, 620), 580); // "smallest": 20 at a time
  assert.equal(nextMaxBytes(420, 700, 650), null); // below MIN_MAX_BYTES
  assert.equal(nextMaxBytes(MIN_MAX_BYTES + 10, 655, 650), MIN_MAX_BYTES);
});

test("production builds size-ranked candidates around the same input, within the overpay check", () => {
  const pay = code("lib/server/pay.ts");
  // Round 1: a small swap per routing mode; the unrestricted reference at the old size when no small
  // route exists or the best small one is more than the margin below the market value.
  assert.match(pay, /for \(const mode of modes\) if \(add\(mode, level, await quote\(mode, level\)\)\) live\.push\(mode\);/);
  assert.match(pay, /if \(smallest \|\| bestOut \* \(10_000n \+ marginBps\) < opts\.fairOutRaw \* 10_000n\) \{\s*add\("unrestricted", REFERENCE_MAX_BYTES, await quote\("unrestricted", REFERENCE_MAX_BYTES\)\);/);
  // Exact final size of each candidate, with and without Slice's own lookup table.
  assert.match(pay, /smallestCompile\(payer, instructions, sliceAlt \? \[jupiterAlts, \[\.\.\.jupiterAlts, sliceAlt\]\] : \[jupiterAlts\]\)/);
  assert.match(pay, /const ranked = rankCandidates\(all, TARGET_TX_BYTES, MAX_OVERPAY\);/);
  // The delivered USDC still covers the amount due, at most MAX_OVERPAY over.
  assert.match(pay, /minOut >= usdcDueRaw && minOut <= usdcDueRaw \+ \(usdcDueRaw \* BigInt\(Math\.round\(MAX_OVERPAY \* 10_000\)\)\) \/ 10_000n/);
  // Checkout passes no routing or size, so it gets both routings and the target.
  assert.match(pay, /routing = "auto",\s*size = "target",/);
  assert.match(pay, /await buildPaymentTransaction\(\{ mint, payer, usdDue, usdcDueRaw, refId \}\)/);
  // Mode and size are recorded on the quote.
  assert.match(pay, /routing: c\.mode,\s*maxBytes: c\.maxBytes,\s*extraCostBps: c\.extraCostBps,/);
  assert.match(pay, /size: \{ \.\.\.size, bytes: final\.bytes, overTarget: final\.bytes > size\.target \}/);
});

test("Slice's lookup table: what it holds and when it pays off", () => {
  const all = sliceTableAddresses("Etkp9TWes6NFJ7XapfTzRHqocWKyQMioMkXFkCZHoR7B", "G4QtnxH159jvpxmqsrNtji3q3yHTWsmNt1vs6zCWNZhS");
  assert.equal(all[0], "Etkp9TWes6NFJ7XapfTzRHqocWKyQMioMkXFkCZHoR7B");
  assert.equal(all[1], "G4QtnxH159jvpxmqsrNtji3q3yHTWsmNt1vs6zCWNZhS");
  assert.ok(all.includes("D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf"), "Jupiter event authority");
  assert.equal(new Set(all).size, all.length);
  assert.ok(all.length <= 20, "fits one create transaction");
  assert.ok(SLICE_TABLE_FIXED_ADDRESSES.every((a) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a)));
  // A second table costs 34 bytes: one account loses 3, two save 28 (SOL), three save 59.
  assert.deepEqual([0, 1, 2, 3].map(extraTableSaving), [0, -3, 28, 59]);
  // The builder uses the table only when the variable is set, and only when it is smaller.
  assert.match(code("lib/server/slice-lookup-table.ts"), /const address = sliceLookupTableAddress\(\);\s*if \(!address\) return null;/);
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
