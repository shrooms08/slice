// Order storage on Redis (Upstash REST), plus an in-memory version for tests. Portable.
// Safety properties:
// - A payment signature maps to exactly one order: the claim and the order record are written in
//   one atomic step, so a crash cannot leave a claim without an order.
// - Processing holds a lock that carries a random token. Only the holder can extend or release
//   it, and order writes during processing are fenced: they succeed only while the writer still
//   holds the lock, so a worker that lost its lock can never overwrite newer state.
// - Broadcasting a transaction (cashback, invoice payment) needs a separate one-shot claim, so two
//   workers can never both send.
import { randomBytes } from "node:crypto";
import type { Order, OrderStatus } from "./types.ts";

/** The Redis commands the store needs; @upstash/redis's client satisfies this. */
export type RedisLike = {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown, opts?: { nx?: boolean; ex?: number }): Promise<unknown>;
  del(...keys: string[]): Promise<number>;
  smembers(key: string): Promise<string[]>;
  zrange(key: string, start: number, stop: number, opts?: { rev?: boolean }): Promise<string[]>;
  mget<T extends unknown[]>(...keys: string[]): Promise<T>;
  eval<TArgs extends unknown[], TData = unknown>(script: string, keys: string[], args: TArgs): Promise<TData>;
};

const k = {
  order: (id: string) => `slice:order:${id}`,
  claim: (signature: string) => `slice:payment:${signature}`,
  lock: (id: string) => `slice:order-lock:${id}`,
  send: (id: string, purpose: string) => `slice:order-send:${id}:${purpose}`,
  byStatus: (status: OrderStatus) => `slice:orders:${status}`,
  /** Sorted set of a payer's order ids, scored by creation time: one lookup for their history. */
  byPayer: (payer: string) => `slice:orders-by-payer:${payer}`,
};

// Each script starts with a tag so MemoryRedis can emulate it in tests.
const CLAIM = `--slice:claim
if redis.call('SET', KEYS[1], ARGV[1], 'NX') then
  redis.call('SET', KEYS[2], ARGV[2])
  redis.call('SADD', KEYS[3], ARGV[1])
  redis.call('ZADD', KEYS[4], ARGV[3], ARGV[1])
  return 1
end
return 0`;
const REPAIR = `--slice:repair
if redis.call('GET', KEYS[1]) == ARGV[1] and redis.call('EXISTS', KEYS[2]) == 0 then
  redis.call('SET', KEYS[2], ARGV[2])
  redis.call('SADD', KEYS[3], ARGV[1])
  redis.call('ZADD', KEYS[4], ARGV[3], ARGV[1])
  return 1
end
return 0`;
const SAVE = `--slice:save
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[2], ARGV[2])
if KEYS[3] ~= KEYS[4] then redis.call('SREM', KEYS[3], ARGV[3]) end
redis.call('SADD', KEYS[4], ARGV[3])
return 1`;
const EXTEND = `--slice:extend
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('EXPIRE', KEYS[1], ARGV[2]) end
return 0`;
const RELEASE = `--slice:release
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0`;

export class LockLostError extends Error {
  constructor(orderId: string) {
    super(`Lost the processing lock for order ${orderId}; stopping without writing.`);
    this.name = "LockLostError";
  }
}

export type Lock = { orderId: string; token: string };
export type ClaimResult = { claimed: boolean; orderId: string };

export class OrderStore {
  private redis: RedisLike;
  constructor(redis: RedisLike) {
    this.redis = redis;
  }

  /**
   * Claims a payment signature and writes its order in one atomic step. Only the first caller gets
   * claimed: true; every later or concurrent caller gets the id that won. If a claim somehow has no
   * order (written by an older version), the order is repaired from this caller's verified draft.
   */
  async claimAndCreate(signature: string, order: Order): Promise<ClaimResult> {
    const score = Date.parse(order.createdAt) || Date.now();
    const won = await this.redis.eval(
      CLAIM,
      [k.claim(signature), k.order(order.id), k.byStatus(order.status), k.byPayer(order.payer)],
      [order.id, JSON.stringify(order), score],
    );
    if (Number(won) === 1) return { claimed: true, orderId: order.id };
    const existing = await this.redis.get<string>(k.claim(signature));
    if (!existing) throw new Error("Payment claim exists but could not be read.");
    if (!(await this.redis.get(k.order(existing)))) {
      const repaired = { ...order, id: existing };
      await this.redis.eval(
        REPAIR,
        [k.claim(signature), k.order(existing), k.byStatus(repaired.status), k.byPayer(repaired.payer)],
        [existing, JSON.stringify(repaired), score],
      );
    }
    return { claimed: false, orderId: existing };
  }

  async orderIdForSignature(signature: string): Promise<string | null> {
    return this.redis.get<string>(k.claim(signature));
  }

  async get(id: string): Promise<Order | null> {
    return this.redis.get<Order>(k.order(id));
  }

  /** Writes an order only while `lock` is still held. Throws LockLostError otherwise. */
  async save(order: Order, previousStatus: OrderStatus, lock: Lock): Promise<Order> {
    const next = { ...order, updatedAt: new Date().toISOString() };
    const ok = await this.redis.eval(
      SAVE,
      [k.lock(order.id), k.order(order.id), k.byStatus(previousStatus), k.byStatus(next.status)],
      [lock.token, JSON.stringify(next), order.id],
    );
    if (Number(ok) !== 1) throw new LockLostError(order.id);
    return next;
  }

  /** A payer's orders, newest first: one sorted-set read, then one multi-get. */
  async ordersForPayer(payer: string, limit = 50): Promise<Order[]> {
    const ids = await this.redis.zrange(k.byPayer(payer), 0, limit - 1, { rev: true });
    if (!ids.length) return [];
    const orders = await this.redis.mget<(Order | null)[]>(...ids.map((id) => k.order(String(id))));
    return orders.filter((o): o is Order => o != null);
  }

  async idsWithStatus(status: OrderStatus): Promise<string[]> {
    return this.redis.smembers(k.byStatus(status));
  }

  /** One worker per order. The lock expires if its worker dies. */
  async lock(id: string, seconds: number): Promise<Lock | null> {
    const token = randomBytes(16).toString("hex");
    const ok = await this.redis.set(k.lock(id), token, { nx: true, ex: seconds });
    return ok === "OK" || ok === true ? { orderId: id, token } : null;
  }

  /** Extends the lock before an irreversible step. Throws if it is no longer ours. */
  async extend(lock: Lock, seconds: number): Promise<void> {
    const ok = await this.redis.eval(EXTEND, [k.lock(lock.orderId)], [lock.token, seconds]);
    if (Number(ok) !== 1) throw new LockLostError(lock.orderId);
  }

  async release(lock: Lock): Promise<void> {
    await this.redis.eval(RELEASE, [k.lock(lock.orderId)], [lock.token]);
  }

  /**
   * One-shot claim to broadcast a transaction for an order (purpose: "cashback-<n>" or "invoice").
   * Returns false if another worker already claimed it.
   */
  async claimSend(id: string, purpose: string, signature: string, seconds: number): Promise<boolean> {
    const ok = await this.redis.set(k.send(id, purpose), signature, { nx: true, ex: seconds });
    return ok === "OK" || ok === true;
  }
}

/** In-memory RedisLike with the same semantics (NX, EX, the scripts above), for tests. */
export class MemoryRedis implements RedisLike {
  private values = new Map<string, { value: string; expiresAt: number | null }>();
  private sets = new Map<string, Set<string>>();
  private zsets = new Map<string, Map<string, number>>();
  private zadd(key: string, score: number, member: string) {
    const z = this.zsets.get(key) ?? new Map<string, number>();
    z.set(member, score);
    this.zsets.set(key, z);
  }
  async zrange(key: string, start: number, stop: number, opts: { rev?: boolean } = {}): Promise<string[]> {
    const sorted = [...(this.zsets.get(key) ?? new Map<string, number>())].sort((a, b) => a[1] - b[1]).map(([m]) => m);
    if (opts.rev) sorted.reverse();
    return sorted.slice(start, stop < 0 ? undefined : stop + 1);
  }
  async mget<T extends unknown[]>(...keys: string[]): Promise<T> {
    return (await Promise.all(keys.map((key) => this.get(key)))) as T;
  }

  private live(key: string) {
    const v = this.values.get(key);
    if (v && v.expiresAt !== null && v.expiresAt <= Date.now()) {
      this.values.delete(key);
      return undefined;
    }
    return v;
  }
  private raw(key: string): string | null {
    return this.live(key)?.value ?? null;
  }
  private put(key: string, value: string, ex?: number) {
    this.values.set(key, { value, expiresAt: ex ? Date.now() + ex * 1000 : null });
  }
  private sadd(key: string, member: string) {
    const s = this.sets.get(key) ?? new Set<string>();
    s.add(member);
    this.sets.set(key, s);
  }
  async get<T>(key: string): Promise<T | null> {
    const v = this.raw(key);
    if (v === null) return null;
    try {
      return JSON.parse(v) as T; // like Upstash: JSON values come back parsed
    } catch {
      return v as T;
    }
  }
  async set(key: string, value: unknown, opts: { nx?: boolean; ex?: number } = {}): Promise<unknown> {
    if (opts.nx && this.live(key)) return null;
    this.put(key, typeof value === "string" ? value : JSON.stringify(value), opts.ex);
    return "OK";
  }
  async del(...keys: string[]): Promise<number> {
    let n = 0;
    for (const key of keys) if (this.values.delete(key)) n++;
    return n;
  }
  async smembers(key: string): Promise<string[]> {
    return [...(this.sets.get(key) ?? [])];
  }
  /** Expire a key now (tests: simulate a lock timing out). */
  expireNow(key: string) {
    this.values.delete(key);
  }
  async eval<TArgs extends unknown[], TData = unknown>(script: string, keys: string[], args: TArgs): Promise<TData> {
    const tag = script.split("\n")[0];
    const a = args.map(String);
    let result = 0;
    if (tag === "--slice:claim") {
      if (!this.live(keys[0])) {
        this.put(keys[0], a[0]);
        this.put(keys[1], a[1]);
        this.sadd(keys[2], a[0]);
        this.zadd(keys[3], Number(a[2]), a[0]);
        result = 1;
      }
    } else if (tag === "--slice:repair") {
      if (this.raw(keys[0]) === a[0] && !this.live(keys[1])) {
        this.put(keys[1], a[1]);
        this.sadd(keys[2], a[0]);
        this.zadd(keys[3], Number(a[2]), a[0]);
        result = 1;
      }
    } else if (tag === "--slice:save") {
      if (this.raw(keys[0]) === a[0]) {
        this.put(keys[1], a[1]);
        if (keys[2] !== keys[3]) this.sets.get(keys[2])?.delete(a[2]);
        this.sadd(keys[3], a[2]);
        result = 1;
      }
    } else if (tag === "--slice:extend") {
      if (this.raw(keys[0]) === a[0]) {
        this.put(keys[0], a[0], Number(a[1]));
        result = 1;
      }
    } else if (tag === "--slice:release") {
      if (this.raw(keys[0]) === a[0]) result = (await this.del(keys[0])) as number;
    } else if (tag === "--slice:cas") {
      if ((this.raw(keys[1]) ?? "0") === a[0]) {
        this.put(keys[0], a[1]);
        this.put(keys[1], a[2]);
        result = 1;
      }
    } else if (tag === "--slice:ratelimit") {
      const v = this.live(keys[0]);
      const n = (v ? Number(v.value) : 0) + 1;
      const expiresAt = v?.expiresAt ?? Date.now() + Number(a[0]) * 1000;
      this.values.set(keys[0], { value: String(n), expiresAt });
      return [n, Math.ceil((expiresAt - Date.now()) / 1000)] as TData;
    } else {
      throw new Error(`MemoryRedis: unknown script ${tag}`);
    }
    return result as TData;
  }
}
