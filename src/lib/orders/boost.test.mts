import { test } from "node:test";
import assert from "node:assert/strict";
import { CASHBACK_RATES, CATALOGUE, fullRate, LEGACY_CASHBACK_RATE, maxFullRate, ratesFor } from "../catalogue.ts";
import { appliedRatePercent, rateBreakdown } from "../rate-text.ts";
import {
  BoostLedger,
  boostConfigFrom,
  confirm,
  decide,
  emptyDoc,
  hold,
  monthOf,
  poolStatus,
  settle,
  usdSetting,
  walletMonthUsd,
  type BoostConfig,
  type BoostDoc,
} from "./boost.ts";
import { cashbackRaw } from "./cashback-math.ts";
import { orderRate, rateFromQuote, validQuoteCashback } from "./rate.ts";
import { MemoryRedis } from "./store.ts";

const CFG: BoostConfig = { budgetUsd: 0.25, capUsdPerWallet: 5 };
const A = "WalletAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const B = "WalletBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
const NOW = Date.parse("2026-12-12T12:00:00Z");
const EXP = NOW + 60_000;

test("every catalogue item has a base and a boost rate", () => {
  for (const item of CATALOGUE) {
    const r = ratesFor(item.id);
    assert.ok(r.baseRate > 0 && r.baseRate < 1, `${item.id} base rate`);
    assert.ok(r.boostRate >= 0 && r.boostRate < 1, `${item.id} boost rate`);
  }
  assert.deepEqual(Object.keys(CASHBACK_RATES).sort(), CATALOGUE.map((i) => i.id).sort(), "no rates for unknown items");
});

test("each tier's total: 2%, 3%, 5%", () => {
  const tiers: Record<string, string[]> = {
    "0.02": ["apple", "amazon", "google-play", "netflix", "xbox-credit"],
    "0.03": ["meta-quest", "nike", "roblox", "gamestop", "southwest"],
    "0.05": ["gta-6", "lululemon", "krispy-kreme", "1-800-flowers", "amc-theatres"],
  };
  for (const [total, ids] of Object.entries(tiers)) {
    for (const id of ids) {
      assert.equal(ratesFor(id).baseRate, 0.01, `${id} base 1%`);
      assert.equal(fullRate(id), Number(total), `${id} total`);
    }
  }
  assert.equal(maxFullRate(), 0.05);
});

test("base plus boost when the pool and the wallet's month allow it", () => {
  const r = hold(emptyDoc(), { id: "q1", payer: A, usd: 0.0008, now: NOW, exp: EXP }, CFG);
  assert.deepEqual(r.decision, { boosted: true });
  assert.equal(poolStatus(r.doc, NOW, CFG).reservedUsd, 0.0008);
  // The order's rate from that quote: 1% + 4% = 5% of the charge.
  const rate = rateFromQuote({ base: 0.01, boost: 0.04, boostUsd: 0.0008 }, "q1", NOW);
  assert.equal(rate.total, 0.05);
  assert.equal(cashbackRaw({ usdCharged: 0.02, stockUsdPerUi: 1, uiMultiplier: 1, decimals: 6, rate: rate.total }).usdValue, 0.001);
});

test("base only: nothing to boost, or no boost applied", () => {
  assert.deepEqual(decide(emptyDoc(), { payer: A, usd: 0, now: NOW }, CFG), { boosted: false, reason: "none" });
  const rate = rateFromQuote({ base: 0.01, boost: 0, boostUsd: 0, noBoost: "pool" }, "q2", NOW);
  assert.equal(rate.total, 0.01);
  assert.equal(cashbackRaw({ usdCharged: 0.02, stockUsdPerUi: 1, uiMultiplier: 1, decimals: 6, rate: rate.total }).usdValue, 0.0002);
});

test("pool exhausted: base rate only, never a partial boost", () => {
  let doc = emptyDoc();
  doc = hold(doc, { id: "q1", payer: A, usd: 0.2, now: NOW, exp: EXP }, CFG).doc;
  // 0.05 left: a 0.06 boost does not fit, so none of it is given.
  const r = hold(doc, { id: "q2", payer: B, usd: 0.06, now: NOW, exp: EXP }, CFG);
  assert.deepEqual(r.decision, { boosted: false, reason: "pool" });
  assert.equal(r.doc.entries.q2, undefined);
  // Exactly the rest still fits.
  assert.deepEqual(hold(doc, { id: "q3", payer: B, usd: 0.05, now: NOW, exp: EXP }, CFG).decision, { boosted: true });
});

test("wallet at its monthly cap: base rate only; other wallets still boosted", () => {
  const cfg = { budgetUsd: 100, capUsdPerWallet: 5 };
  let doc = emptyDoc();
  doc = confirm(doc, { id: "q1", payer: A, usd: 4.99, month: monthOf(NOW), now: NOW });
  doc = settle(doc, { id: "q1", outcome: "paid", now: NOW });
  assert.equal(walletMonthUsd(doc, A, monthOf(NOW), NOW), 4.99);
  assert.deepEqual(hold(doc, { id: "q2", payer: A, usd: 0.02, now: NOW, exp: EXP }, cfg).decision, { boosted: false, reason: "cap" });
  assert.deepEqual(hold(doc, { id: "q3", payer: A, usd: 0.01, now: NOW, exp: EXP }, cfg).decision, { boosted: true }, "up to the cap exactly");
  assert.deepEqual(hold(doc, { id: "q4", payer: B, usd: 0.02, now: NOW, exp: EXP }, cfg).decision, { boosted: true });
});

test("month rollover is in UTC: the cap starts again on the 1st at 00:00 UTC", () => {
  const cfg = { budgetUsd: 100, capUsdPerWallet: 1 };
  const dec31 = Date.parse("2026-12-31T23:59:59Z");
  const jan1 = Date.parse("2027-01-01T00:00:00Z");
  assert.equal(monthOf(dec31), "2026-12");
  assert.equal(monthOf(jan1), "2027-01");
  let doc = confirm(emptyDoc(), { id: "q1", payer: A, usd: 1, month: monthOf(dec31), now: dec31 });
  doc = settle(doc, { id: "q1", outcome: "paid", now: dec31 });
  assert.deepEqual(hold(doc, { id: "q2", payer: A, usd: 0.5, now: dec31, exp: dec31 + 60_000 }, cfg).decision, { boosted: false, reason: "cap" });
  assert.deepEqual(hold(doc, { id: "q3", payer: A, usd: 0.5, now: jan1, exp: jan1 + 60_000 }, cfg).decision, { boosted: true });
  // A local evening in UTC-5 on Dec 31 is already January 1 in UTC: January's cap applies.
  assert.equal(monthOf(Date.parse("2026-12-31T20:00:00-05:00")), "2027-01");
});

test("reservation released when the order fails or is refunded", () => {
  let doc = hold(emptyDoc(), { id: "q1", payer: A, usd: 0.2, now: NOW, exp: EXP }, CFG).doc;
  doc = confirm(doc, { id: "q1", payer: A, usd: 0.2, month: monthOf(NOW), now: NOW });
  assert.equal(poolStatus(doc, NOW, CFG).leftUsd, 0.05);
  doc = settle(doc, { id: "q1", outcome: "released", now: NOW });
  const s = poolStatus(doc, NOW, CFG);
  assert.equal(s.reservedUsd, 0);
  assert.equal(s.paidUsd, 0);
  assert.equal(s.leftUsd, 0.25);
  assert.equal(walletMonthUsd(doc, A, monthOf(NOW), NOW), 0, "the wallet's month is freed too");
});

test("a quote that expires unused gives its hold back", () => {
  const doc = hold(emptyDoc(), { id: "q1", payer: A, usd: 0.2, now: NOW, exp: EXP }, CFG).doc;
  assert.equal(poolStatus(doc, EXP - 1, CFG).reservedUsd, 0.2);
  assert.equal(poolStatus(doc, EXP + 1, CFG).reservedUsd, 0);
  assert.deepEqual(hold(doc, { id: "q2", payer: B, usd: 0.2, now: EXP + 1, exp: EXP + 60_000 }, CFG).decision, { boosted: true });
});

test("no double count on retry: holding, confirming and paying twice count once", () => {
  let doc = hold(emptyDoc(), { id: "q1", payer: A, usd: 0.1, now: NOW, exp: EXP }, CFG).doc;
  doc = hold(doc, { id: "q1", payer: A, usd: 0.1, now: NOW, exp: EXP }, CFG).doc;
  assert.equal(poolStatus(doc, NOW, CFG).reservedUsd, 0.1);
  doc = confirm(doc, { id: "q1", payer: A, usd: 0.1, month: monthOf(NOW), now: NOW });
  doc = confirm(doc, { id: "q1", payer: A, usd: 0.1, month: monthOf(NOW), now: NOW });
  doc = settle(doc, { id: "q1", outcome: "paid", now: NOW });
  doc = settle(doc, { id: "q1", outcome: "paid", now: NOW });
  doc = confirm(doc, { id: "q1", payer: A, usd: 0.1, month: monthOf(NOW), now: NOW }); // a late resumed run
  doc = settle(doc, { id: "q1", outcome: "released", now: NOW }); // and a stray release
  const s = poolStatus(doc, NOW, CFG);
  assert.equal(s.paidUsd, 0.1);
  assert.equal(s.reservedUsd, 0);
  assert.equal(walletMonthUsd(doc, A, monthOf(NOW), NOW), 0.1);
});

test("rate locked in the quote: honoured at fulfilment even if the pool ran out since", () => {
  // The quote held the last of the pool; the hold lapsed (a very late fulfilment) and another
  // order took the budget. The order still gets the boost its signed quote promised.
  let doc = hold(emptyDoc(), { id: "q1", payer: A, usd: 0.2, now: NOW, exp: EXP }, CFG).doc;
  const late = EXP + 60 * 60_000;
  doc = hold(doc, { id: "q2", payer: B, usd: 0.25, now: late, exp: late + 60_000 }, CFG).doc;
  assert.equal(poolStatus(doc, late, CFG).leftUsd, 0);
  doc = confirm(doc, { id: "q1", payer: A, usd: 0.2, month: monthOf(NOW), now: late });
  assert.equal(doc.entries.q1.state, "reserved");
  const rate = rateFromQuote({ base: 0.01, boost: 0.04, boostUsd: 0.2 }, "q1", NOW);
  assert.equal(orderRate({ cashback: { mint: "m", attempts: 0, rate } }), 0.05);
  // A tampered quote cashback field is rejected (the HMAC also covers it).
  assert.equal(validQuoteCashback({ base: 0.01, boost: 0.04, boostUsd: 0.2 }), true);
  assert.equal(validQuoteCashback({ base: 1.5, boost: 0, boostUsd: 0 }), false);
  assert.equal(validQuoteCashback({ base: 0.01, boost: 0, boostUsd: 0, noBoost: "other" }), false);
});

test("old orders without a stored rate keep showing and earning 5%", () => {
  const old = { cashback: { mint: "m", attempts: 0 } };
  assert.equal(orderRate(old), LEGACY_CASHBACK_RATE);
  assert.equal(appliedRatePercent(undefined), "5%");
  assert.equal(rateBreakdown(undefined), null);
  // An in-flight quote issued before the change carries no cashback field: 5% too.
  assert.equal(rateFromQuote(undefined, "q").total, 0.05);
  assert.equal(rateBreakdown(rateFromQuote(undefined, "q")), null);
  // The amount for such an order: 5% of the charge (the old default).
  assert.equal(cashbackRaw({ usdCharged: 0.02, stockUsdPerUi: 1, uiMultiplier: 1, decimals: 6 }).usdValue, 0.001);
});

test("breakdown text for each case", () => {
  assert.equal(rateBreakdown(rateFromQuote({ base: 0.01, boost: 0.02, boostUsd: 1 }, "q")), "1% Slice rate + 2% launch boost");
  assert.equal(rateBreakdown(rateFromQuote({ base: 0.01, boost: 0, boostUsd: 0, noBoost: "pool" }, "q")), "1% Slice rate (launch boost pool was used up)");
  assert.equal(rateBreakdown(rateFromQuote({ base: 0.01, boost: 0, boostUsd: 0, noBoost: "cap" }, "q")), "1% Slice rate (monthly boost limit reached)");
  assert.equal(appliedRatePercent(rateFromQuote({ base: 0.01, boost: 0.02, boostUsd: 1 }, "q")), "3%");
});

test("settings: defaults and invalid values", () => {
  assert.deepEqual(boostConfigFrom({}), { budgetUsd: 0.25, capUsdPerWallet: 5 });
  assert.deepEqual(boostConfigFrom({ LAUNCH_POOL_USD: "12.5", BOOST_CAP_USD_PER_WALLET: "0" }), { budgetUsd: 12.5, capUsdPerWallet: 0 });
  assert.equal(usdSetting("abc", 3), 3);
  assert.equal(usdSetting("-1", 3), 3);
  assert.equal(usdSetting(" ", 3), 3);
});

test("ledger in Redis: concurrent quotes never overspend the pool", async () => {
  const ledger = new BoostLedger(new MemoryRedis(), { budgetUsd: 0.25, capUsdPerWallet: 5 });
  // 20 quotes of 0.02 at once: exactly 12 fit in 0.25 (0.24), the rest get the base rate.
  const results = await Promise.all(
    Array.from({ length: 20 }, (_, i) => ledger.hold({ id: `q${i}`, payer: i % 2 ? A : B, usd: 0.02, exp: Date.now() + 60_000 })),
  );
  assert.equal(results.filter((r) => r.boosted).length, 12);
  assert.ok(results.filter((r) => !r.boosted).every((r) => !r.boosted && r.reason === "pool"));
  const s = await ledger.status();
  assert.equal(s.reservedUsd, 0.24);
  assert.equal(s.percentLeft, 4);
});

test("pool status is reported in percent, never above 100 or below 0", () => {
  const doc: BoostDoc = { ...emptyDoc(), paidUsd: 0.3 };
  assert.equal(poolStatus(doc, NOW, CFG).percentLeft, 0);
  assert.equal(poolStatus(emptyDoc(), NOW, CFG).percentLeft, 100);
  assert.equal(poolStatus(emptyDoc(), NOW, { budgetUsd: 0, capUsdPerWallet: 5 }).percentLeft, 0);
});
