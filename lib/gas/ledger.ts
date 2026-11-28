import { redisCredentials } from "@/lib/intents/guard";

/** Records gas top-ups for the daily caps, and serializes sends behind one lock. */
export interface GasLedger {
  userSendsToday(userId: string): Promise<number>;
  globalWeiToday(): Promise<bigint>;
  record(userId: string, amountWei: bigint): Promise<void>;
  /** Each user's first top-up is free; this never expires. */
  freeTopUpUsed(userId: string): Promise<boolean>;
  markFreeTopUpUsed(userId: string): Promise<void>;
  /** Top-ups a user paid for but did not get (the ETH send failed after the charge). */
  credits(userId: string): Promise<number>;
  addCredit(userId: string): Promise<void>;
  /** Spends one credit; false when there is none. */
  consumeCredit(userId: string): Promise<boolean>;
  /** A USDC charge whose outcome was not confirmed; settled on the user's next top-up. */
  pendingCharge(userId: string): Promise<PendingCharge | null>;
  setPendingCharge(userId: string, charge: PendingCharge): Promise<void>;
  clearPendingCharge(userId: string): Promise<void>;
  /**
   * Runs `fn` while holding the single drip lock, waiting for it if another
   * send holds it. One lock for everyone prevents a double send to the same
   * user and nonce clashes on the funding wallet; volume is low enough.
   */
  withLock<T>(fn: () => Promise<T>): Promise<T | "busy">;
}

/** Enough to ask USDC later whether the authorization was used, and until when it could be. */
export interface PendingCharge {
  from: `0x${string}`;
  nonce: `0x${string}`;
  /** Unix seconds, as a decimal string. */
  validBefore: string;
}

export interface LockWait {
  timeoutMs: number;
  pollMs: number;
}

// 15 s of waiting + broadcast + a 20 s receipt wait stays inside the route's 60 s maxDuration.
const DEFAULT_LOCK_WAIT: LockWait = { timeoutMs: 15_000, pollMs: 500 };
const DAY_MS = 24 * 60 * 60 * 1000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Polls `tryAcquire` until it succeeds or the wait times out. */
async function acquire(tryAcquire: () => Promise<boolean> | boolean, wait: LockWait): Promise<boolean> {
  const deadline = Date.now() + wait.timeoutMs;
  while (!(await tryAcquire())) {
    if (Date.now() >= deadline) return false;
    await sleep(wait.pollMs);
  }
  return true;
}

/** Per server instance, over a rolling 24 hours: for local work without Redis. */
export function createMemoryLedger(now: () => number = Date.now, lockWait: LockWait = DEFAULT_LOCK_WAIT): GasLedger {
  let sends: { userId: string; amountWei: bigint; at: number }[] = [];
  let locked = false;
  const freeUsed = new Set<string>();
  const creditCounts = new Map<string, number>();
  const pending = new Map<string, PendingCharge>();
  const recent = () => {
    const since = now() - DAY_MS;
    sends = sends.filter((send) => send.at > since);
    return sends;
  };

  return {
    async userSendsToday(userId) {
      return recent().filter((send) => send.userId === userId).length;
    },
    async globalWeiToday() {
      return recent().reduce((total, send) => total + send.amountWei, 0n);
    },
    async record(userId, amountWei) {
      sends.push({ userId, amountWei, at: now() });
    },
    async freeTopUpUsed(userId) {
      return freeUsed.has(userId);
    },
    async markFreeTopUpUsed(userId) {
      freeUsed.add(userId);
    },
    async credits(userId) {
      return creditCounts.get(userId) ?? 0;
    },
    async addCredit(userId) {
      creditCounts.set(userId, (creditCounts.get(userId) ?? 0) + 1);
    },
    async consumeCredit(userId) {
      const count = creditCounts.get(userId) ?? 0;
      if (count <= 0) return false;
      creditCounts.set(userId, count - 1);
      return true;
    },
    async pendingCharge(userId) {
      return pending.get(userId) ?? null;
    },
    async setPendingCharge(userId, charge) {
      pending.set(userId, charge);
    },
    async clearPendingCharge(userId) {
      pending.delete(userId);
    },
    async withLock(fn) {
      const acquired = await acquire(() => (locked ? false : (locked = true)), lockWait);
      if (!acquired) return "busy";
      try {
        return await fn();
      } finally {
        locked = false;
      }
    },
  };
}

/** The slice of `@upstash/redis` the ledger uses. */
export interface RedisLike {
  get(key: string): Promise<string | number | object | null>;
  set(key: string, value: string, opts?: { nx?: boolean; px?: number }): Promise<"OK" | string | null>;
  del(key: string): Promise<number>;
  incr(key: string): Promise<number>;
  decr(key: string): Promise<number>;
  incrby(key: string, by: number): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
}

const LOCK_KEY = "ruma:gas:lock";
const LOCK_TTL_MS = 60_000;
const COUNTER_TTL_S = 2 * 24 * 60 * 60;
const WEI_PER_GWEI = 1_000_000_000n;

/**
 * Exact across Vercel instances; counts per UTC calendar day. The global total
 * is kept in gwei (rounded up): Upstash parses replies into JS numbers, and a
 * day's total in wei could pass 2^53.
 */
export function createRedisLedger(redis: RedisLike, now: () => number = Date.now, lockWait: LockWait = DEFAULT_LOCK_WAIT): GasLedger {
  const day = () => new Date(now()).toISOString().slice(0, 10);
  const userKey = (userId: string) => `ruma:gas:user:${userId}:${day()}`;
  const globalKey = () => `ruma:gas:global:${day()}`;

  return {
    async userSendsToday(userId) {
      return Number((await redis.get(userKey(userId))) ?? 0);
    },
    async globalWeiToday() {
      return BigInt(String((await redis.get(globalKey())) ?? 0)) * WEI_PER_GWEI;
    },
    async record(userId, amountWei) {
      const user = userKey(userId);
      const global = globalKey();
      await redis.incr(user);
      await redis.expire(user, COUNTER_TTL_S);
      await redis.incrby(global, Number((amountWei + WEI_PER_GWEI - 1n) / WEI_PER_GWEI));
      await redis.expire(global, COUNTER_TTL_S);
    },
    async freeTopUpUsed(userId) {
      return (await redis.get(`ruma:gas:free:${userId}`)) !== null;
    },
    async markFreeTopUpUsed(userId) {
      await redis.set(`ruma:gas:free:${userId}`, "1");
    },
    async credits(userId) {
      return Number((await redis.get(`ruma:gas:credit:${userId}`)) ?? 0);
    },
    async addCredit(userId) {
      await redis.incr(`ruma:gas:credit:${userId}`);
    },
    async consumeCredit(userId) {
      // DECR is atomic, so two requests cannot both spend the last credit.
      const key = `ruma:gas:credit:${userId}`;
      if ((await redis.decr(key)) >= 0) return true;
      await redis.incr(key);
      return false;
    },
    async pendingCharge(userId) {
      const raw = await redis.get(`ruma:gas:pending:${userId}`);
      if (raw === null) return null;
      // Upstash may hand back the parsed JSON object rather than the string.
      return (typeof raw === "string" ? JSON.parse(raw) : raw) as PendingCharge;
    },
    async setPendingCharge(userId, charge) {
      await redis.set(`ruma:gas:pending:${userId}`, JSON.stringify(charge));
    },
    async clearPendingCharge(userId) {
      await redis.del(`ruma:gas:pending:${userId}`);
    },
    async withLock(fn) {
      const token = crypto.randomUUID();
      const acquired = await acquire(async () => (await redis.set(LOCK_KEY, token, { nx: true, px: LOCK_TTL_MS })) !== null, lockWait);
      if (!acquired) return "busy";
      try {
        return await fn();
      } finally {
        // Only release our own lock: if it expired mid-send, another call may hold it now.
        if ((await redis.get(LOCK_KEY)) === token) await redis.del(LOCK_KEY);
      }
    },
  };
}

/**
 * Redis when Upstash is connected. Memory is only for local work: in
 * production each serverless instance would keep its own caps and its own
 * lock, which a hot wallet cannot afford, so there it is "unavailable".
 */
export function ledgerKind(env: Record<string, string | undefined> = process.env): "redis" | "memory" | "unavailable" {
  if (redisCredentials(env)) return "redis";
  return env.VERCEL_ENV === "production" ? "unavailable" : "memory";
}

let shared: Promise<GasLedger> | undefined;

/** One per server instance; null when `ledgerKind()` is "unavailable". */
export async function getGasLedger(): Promise<GasLedger | null> {
  const kind = ledgerKind();
  if (kind === "unavailable") return null;
  shared ??= (async () => {
    if (kind === "memory") return createMemoryLedger();
    const { Redis } = await import("@upstash/redis");
    return createRedisLedger(new Redis(redisCredentials()!) as unknown as RedisLike);
  })();
  return shared;
}
