// The launch boost: rules (pure, unit tested) and their storage in Redis. Portable: used by the
// Next app (quote, fulfilment, order processing, /api/pool) and by the Node scripts.
//
// Cashback = the item's base rate, plus its boost rate only if the boost pool can cover the whole
// boost and the paying wallet stays within its monthly cap. Never a partial boost.
//
// Lifecycle of one boost (keyed by the quote reference id, so a retried order never counts twice):
//   quote made   -> "held" until the quote's payment window is over (then it lapses by itself)
//   order created-> "reserved" (no expiry): the order now owes it
//   cashback sent-> paid (moves to the paid total and the wallet's month)
//   order refunded or failed -> released
// The pool counts held + reserved + paid against its budget; a wallet's month counts its held,
// reserved and paid boosts from quotes made in that calendar month (UTC).
import { ratesFor } from "../catalogue.ts";
import { hasBoost, type QuoteCashback } from "./rate.ts";
import type { RedisLike } from "./store.ts";
import type { Order } from "./types.ts";

export type BoostConfig = {
  /** Launch boost budget, US dollars (LAUNCH_POOL_USD). */
  budgetUsd: number;
  /** Most boost one wallet can earn in a calendar month (UTC), US dollars (BOOST_CAP_USD_PER_WALLET). */
  capUsdPerWallet: number;
};

export const DEFAULT_LAUNCH_POOL_USD = 0.25;
export const DEFAULT_BOOST_CAP_USD_PER_WALLET = 5;
/** A dollar setting: a non-negative number, else the default (missing, empty or invalid). */
export function usdSetting(raw: string | undefined, fallback: number): number {
  const t = raw?.trim();
  if (!t || !/^\d+(\.\d+)?$/.test(t)) return fallback;
  return Number(t);
}

/** LAUNCH_POOL_USD (default 0.25) and BOOST_CAP_USD_PER_WALLET (default 5), from an env object. */
export function boostConfigFrom(env: Record<string, string | undefined>): BoostConfig {
  return {
    budgetUsd: usdSetting(env.LAUNCH_POOL_USD, DEFAULT_LAUNCH_POOL_USD),
    capUsdPerWallet: usdSetting(env.BOOST_CAP_USD_PER_WALLET, DEFAULT_BOOST_CAP_USD_PER_WALLET),
  };
}

/** A hold outlives its quote by this much, so a payment that lands late still finds it. */
export const HOLD_GRACE_MS = 15 * 60_000;

/** Why an order earns only the base rate. */
export type NoBoostReason = "pool" | "cap";

export type BoostEntry = {
  usd: number;
  payer: string;
  /** Calendar month (UTC) of the quote, "YYYY-MM". */
  month: string;
  state: "held" | "reserved";
  /** Held entries lapse at this time (ms); reserved entries never do. */
  exp: number | null;
};

export type BoostDoc = {
  entries: Record<string, BoostEntry>;
  paidUsd: number;
  /** Paid boost per "payer|month". */
  paidByWallet: Record<string, number>;
  /** Settled boosts, so paying or releasing twice changes nothing. */
  done: Record<string, { state: "paid" | "released"; month: string }>;
};

export const emptyDoc = (): BoostDoc => ({ entries: {}, paidUsd: 0, paidByWallet: {}, done: {} });

/** "YYYY-MM" of a time, in UTC. */
export function monthOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 7);
}

/** Cents-and-below rounding noise never decides a boost: amounts are kept to 1e-9 dollars. */
const r9 = (n: number) => Math.round(n * 1e9) / 1e9;

function previousMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/** Drops lapsed holds, and per-month records older than last month. */
export function prune(doc: BoostDoc, now: number): BoostDoc {
  const keep = new Set([monthOf(now), previousMonth(monthOf(now))]);
  const entries = Object.fromEntries(Object.entries(doc.entries).filter(([, e]) => e.state === "reserved" || (e.exp ?? 0) > now));
  const paidByWallet = Object.fromEntries(Object.entries(doc.paidByWallet).filter(([key]) => keep.has(key.split("|")[1])));
  const done = Object.fromEntries(Object.entries(doc.done).filter(([, d]) => keep.has(d.month)));
  return { ...doc, entries, paidByWallet, done };
}

/** Held and reserved boost dollars (lapsed holds excluded). */
export function reservedUsd(doc: BoostDoc, now: number): number {
  return r9(Object.values(doc.entries).reduce((s, e) => s + (e.state === "reserved" || (e.exp ?? 0) > now ? e.usd : 0), 0));
}

/** A wallet's boost in a month: paid plus held and reserved. */
export function walletMonthUsd(doc: BoostDoc, payer: string, month: string, now: number): number {
  const live = Object.values(doc.entries).filter((e) => e.payer === payer && e.month === month && (e.state === "reserved" || (e.exp ?? 0) > now));
  return r9((doc.paidByWallet[`${payer}|${month}`] ?? 0) + live.reduce((s, e) => s + e.usd, 0));
}

export type PoolStatus = { budgetUsd: number; reservedUsd: number; paidUsd: number; leftUsd: number; percentLeft: number };

export function poolStatus(doc: BoostDoc, now: number, cfg: BoostConfig): PoolStatus {
  const reserved = reservedUsd(doc, now);
  const left = Math.max(0, r9(cfg.budgetUsd - reserved - doc.paidUsd));
  const percentLeft = cfg.budgetUsd > 0 ? Math.max(0, Math.min(100, Math.floor((left / cfg.budgetUsd) * 100))) : 0;
  return { budgetUsd: cfg.budgetUsd, reservedUsd: reserved, paidUsd: r9(doc.paidUsd), leftUsd: left, percentLeft };
}

export type BoostDecision = { boosted: true } | { boosted: false; reason: NoBoostReason | "none" };

/** Whether a boost of `usd` fits the pool and the wallet's month, without changing anything. */
export function decide(doc: BoostDoc, q: { payer: string | null; usd: number; now: number }, cfg: BoostConfig): BoostDecision {
  if (!(q.usd > 0)) return { boosted: false, reason: "none" };
  const pool = poolStatus(doc, q.now, cfg);
  if (r9(pool.reservedUsd + pool.paidUsd + q.usd) > r9(cfg.budgetUsd)) return { boosted: false, reason: "pool" };
  if (q.payer && r9(walletMonthUsd(doc, q.payer, monthOf(q.now), q.now) + q.usd) > r9(cfg.capUsdPerWallet)) return { boosted: false, reason: "cap" };
  return { boosted: true };
}

/**
 * Quote time: decides the boost and, when it applies, holds it under the quote id until `exp`.
 * The same quote id always gets the same answer.
 */
export function hold(doc: BoostDoc, q: { id: string; payer: string; usd: number; now: number; exp: number }, cfg: BoostConfig): { doc: BoostDoc; decision: BoostDecision } {
  const d = prune(doc, q.now);
  if (d.entries[q.id] || d.done[q.id]?.state === "paid") return { doc: d, decision: { boosted: true } };
  const decision = decide(d, { payer: q.payer, usd: q.usd, now: q.now }, cfg);
  if (!decision.boosted) return { doc: d, decision };
  const entry: BoostEntry = { usd: r9(q.usd), payer: q.payer, month: monthOf(q.now), state: "held", exp: q.exp };
  return { doc: { ...d, entries: { ...d.entries, [q.id]: entry } }, decision };
}

/**
 * Order created: the quote's boost becomes a reservation. The signed quote promised it, so it is
 * honoured even if the hold has lapsed (a very late fulfilment). Idempotent.
 */
export function confirm(doc: BoostDoc, q: { id: string; payer: string; usd: number; month: string; now: number }): BoostDoc {
  const d = prune(doc, q.now);
  if (d.done[q.id]) return d;
  const existing = d.entries[q.id];
  const entry: BoostEntry = existing
    ? { ...existing, state: "reserved", exp: null }
    : { usd: r9(q.usd), payer: q.payer, month: q.month, state: "reserved", exp: null };
  return { ...d, entries: { ...d.entries, [q.id]: entry } };
}

/** Cashback sent ("paid") or order refunded or failed ("released"). Idempotent. */
export function settle(doc: BoostDoc, q: { id: string; outcome: "paid" | "released"; now: number }): BoostDoc {
  const d = prune(doc, q.now);
  if (d.done[q.id]) return d;
  const e = d.entries[q.id];
  if (!e) return d;
  const { [q.id]: _gone, ...entries } = d.entries;
  void _gone;
  const done = { ...d.done, [q.id]: { state: q.outcome, month: e.month } };
  if (q.outcome === "released") return { ...d, entries, done };
  const key = `${e.payer}|${e.month}`;
  return { entries, done, paidUsd: r9(d.paidUsd + e.usd), paidByWallet: { ...d.paidByWallet, [key]: r9((d.paidByWallet[key] ?? 0) + e.usd) } };
}

// ---------- storage ----------

const KEY = "slice:boost:ledger";
const VERSION = "slice:boost:ledger:v";
/** Compare-and-set: writes only if nobody wrote since we read (version check). */
export const BOOST_CAS = `--slice:cas
local v = redis.call('GET', KEYS[2])
if (v or '0') ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2])
redis.call('SET', KEYS[2], ARGV[3])
return 1`;

/** The boost ledger in Redis: every change is an atomic compare-and-set of the whole ledger. */
export class BoostLedger {
  private redis: RedisLike;
  readonly cfg: BoostConfig;
  constructor(redis: RedisLike, cfg: BoostConfig) {
    this.redis = redis;
    this.cfg = cfg;
  }

  async read(): Promise<{ doc: BoostDoc; version: number }> {
    const [doc, v] = await this.redis.mget<[BoostDoc | null, number | string | null]>(KEY, VERSION);
    return { doc: doc ?? emptyDoc(), version: Number(v ?? 0) || 0 };
  }

  /** Applies `change` atomically, retrying if another writer got there first. */
  private async update<T>(change: (doc: BoostDoc) => { doc: BoostDoc; result: T }): Promise<T> {
    for (let attempt = 0; attempt < 12; attempt++) {
      const { doc, version } = await this.read();
      const { doc: next, result } = change(doc);
      const ok = await this.redis.eval(BOOST_CAS, [KEY, VERSION], [String(version), JSON.stringify(next), String(version + 1)]);
      if (Number(ok) === 1) return result;
      await new Promise((r) => setTimeout(r, 5 + Math.random() * 20 * (attempt + 1)));
    }
    throw new Error("The boost ledger is busy. Try again.");
  }

  async status(now = Date.now()): Promise<PoolStatus> {
    return poolStatus((await this.read()).doc, now, this.cfg);
  }

  /** A preview for the checkout screen (nothing is held). */
  async preview(payer: string | null, usd: number, now = Date.now()): Promise<BoostDecision> {
    return decide((await this.read()).doc, { payer, usd, now }, this.cfg);
  }

  hold(q: { id: string; payer: string; usd: number; exp: number }, now = Date.now()): Promise<BoostDecision> {
    return this.update((doc) => {
      const r = hold(doc, { ...q, now, exp: q.exp + HOLD_GRACE_MS }, this.cfg);
      return { doc: r.doc, result: r.decision };
    });
  }

  confirm(q: { id: string; payer: string; usd: number; month: string }, now = Date.now()): Promise<void> {
    return this.update((doc) => ({ doc: confirm(doc, { ...q, now }), result: undefined }));
  }

  settle(id: string, outcome: "paid" | "released", now = Date.now()): Promise<void> {
    return this.update((doc) => ({ doc: settle(doc, { id, outcome, now }), result: undefined }));
  }
}

/** The order-processing hooks (see ProcessDeps.boost) for a ledger. Orders without a boost are skipped. */
export function boostHooks(ledger: BoostLedger) {
  return {
    async confirm(order: Order) {
      if (!hasBoost(order)) return;
      const r = order.cashback.rate!;
      await ledger.confirm({ id: r.quoteId, payer: order.payer, usd: r.boostUsd, month: monthOf(r.quotedAt ?? Date.parse(order.createdAt)) });
    },
    async settle(order: Order, outcome: "paid" | "released") {
      if (!hasBoost(order)) return;
      await ledger.settle(order.cashback.rate!.quoteId, outcome);
    },
  };
}

/**
 * The cashback a quote promises: the item's base rate, plus its boost if the ledger can hold the
 * whole boost (boostRate times the USD charged) for this wallet under the quote id. Used by
 * /api/pay/prepare; the result goes into the signed quote reference.
 */
export async function quoteCashback(ledger: BoostLedger, q: { itemId: string; refId: string; payer: string; usdDue: number; exp: number }, now = Date.now()): Promise<QuoteCashback> {
  const { baseRate, boostRate } = ratesFor(q.itemId);
  const boostUsd = Math.round(q.usdDue * boostRate * 1e9) / 1e9;
  if (!(boostUsd > 0)) return { base: baseRate, boost: 0, boostUsd: 0 };
  const decision = await ledger.hold({ id: q.refId, payer: q.payer, usd: boostUsd, exp: q.exp }, now);
  if (decision.boosted) return { base: baseRate, boost: boostRate, boostUsd };
  return { base: baseRate, boost: 0, boostUsd: 0, ...(decision.reason !== "none" ? { noBoost: decision.reason } : {}) };
}
