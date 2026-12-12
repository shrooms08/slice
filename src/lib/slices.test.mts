import { test } from "node:test";
import assert from "node:assert/strict";
import { CATALOGUE } from "./catalogue.ts";
import { headline, holdingValue, totals } from "./slices.ts";
import { clientIp, rateLimit } from "./rate-limit.ts";
import { MemoryRedis } from "./orders/store.ts";

const item = (id: string) => CATALOGUE.find((i) => i.id === id)!;

test("GTA 6 headline: share of a 79.99 USD copy", () => {
  // 0.018 TTWO at $222 = $3.996 -> 3.996 / 79.99 = 4.995...%
  const h = headline(item("gta-6"), holdingValue(0.018, { usd: 222, eur: 206 }));
  assert.equal(h.text, "Your Take-Two slice is worth 5.00% of a copy of GTA 6");
  assert.equal(h.basis, null);
  assert.equal(headline(item("gta-6"), { usd: 80, eur: 74 }).text, "Your Take-Two slice is worth 100% of a copy of GTA 6");
  assert.equal(headline(item("gta-6"), { usd: 12, eur: 11 }).text, "Your Take-Two slice is worth 15.0% of a copy of GTA 6");
});

test("subscription headline: months of a monthly plan, in the plan's currency", () => {
  // Netflix: EUR 13.99/month, not confirmed on an official page, so labelled an example price.
  const n = headline(item("netflix"), { usd: 30.15, eur: 27.98 });
  assert.equal(n.text, "Your slices are worth 2.0 months of Netflix");
  assert.equal(n.basis, "based on an example plan price of €13.99/month");
  // Amazon Prime: EUR 8.99/month, confirmed on amazon.de.
  assert.equal(headline(item("amazon"), { usd: 20, eur: 17.98 }).basis, "based on a €8.99/month plan");
  // Under one month shows two decimals; exactly one month is singular.
  assert.equal(headline(item("google-play"), { usd: 1, eur: 0.25 }).text, "Your slices are worth 0.05 months of Google Play Pass");
  assert.equal(headline(item("amazon"), { usd: 9.7, eur: 8.99 }).text, "Your slices are worth 1.0 month of Amazon Prime");
  // Apple Music: EUR 11.99/month (confirmed). EUR 191.84 = 16 months.
  assert.equal(headline(item("apple"), { usd: 206, eur: 191.84 }).text, "Your slices are worth 16 months of Apple Music");
});

test("totals add values and weight the 24h change by value", () => {
  const t = totals([
    { itemId: "a", symbol: "A", company: "A", amount: 1, price: { usd: 30, eur: 28 }, value: { usd: 30, eur: 28 }, change24hPct: 10 },
    { itemId: "b", symbol: "B", company: "B", amount: 1, price: { usd: 10, eur: 9 }, value: { usd: 10, eur: 9 }, change24hPct: -10 },
  ]);
  assert.equal(t.usd, 40);
  assert.equal(t.eur, 37);
  assert.equal(t.change24hPct, 5); // (30*10 + 10*-10) / 40
});

test("rate limit: allows up to the limit per window, then refuses with a retry time", async () => {
  const redis = new MemoryRedis();
  const opts = { name: "prepare", key: "203.0.113.7", limit: 3, windowSeconds: 60 };
  const results = [];
  for (let i = 0; i < 5; i++) results.push(await rateLimit(redis, opts));
  assert.deepEqual(results.map((r) => r.allowed), [true, true, true, false, false]);
  assert.ok(results[4].retryAfterSeconds > 0 && results[4].retryAfterSeconds <= 60);
  // Another IP and another route have their own counters.
  assert.equal((await rateLimit(redis, { ...opts, key: "198.51.100.2" })).allowed, true);
  assert.equal((await rateLimit(redis, { ...opts, name: "fulfil" })).allowed, true);
});

test("rate limit: the window resets", async () => {
  const redis = new MemoryRedis();
  const opts = { name: "prepare", key: "203.0.113.7", limit: 1, windowSeconds: 60 };
  assert.equal((await rateLimit(redis, opts)).allowed, true);
  assert.equal((await rateLimit(redis, opts)).allowed, false);
  redis.expireNow("slice:ratelimit:prepare:203.0.113.7");
  assert.equal((await rateLimit(redis, opts)).allowed, true);
});

test("client IP comes from the first x-forwarded-for entry", () => {
  const h = (m: Record<string, string>) => ({ get: (n: string) => m[n] ?? null });
  assert.equal(clientIp(h({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" })), "203.0.113.7");
  assert.equal(clientIp(h({ "x-real-ip": "198.51.100.2" })), "198.51.100.2");
  assert.equal(clientIp(h({})), "unknown");
  assert.equal(clientIp(h({ "x-forwarded-for": "evil:key*{}" })), "e:e");
});

test("tiny test-mode holdings never read as zero", () => {
  // 0.000008 TTWO at $232.93 = $0.00186 -> 0.0023% of a $79.99 copy
  const h = headline(item("gta-6"), holdingValue(0.000008, { usd: 232.93, eur: 216 }));
  assert.equal(h.text, "Your Take-Two slice is worth 0.0023% of a copy of GTA 6");
  assert.equal(headline(item("netflix"), { usd: 0.005, eur: 0.0043 }).text, "Your slices are worth 0.00031 months of Netflix");
});
