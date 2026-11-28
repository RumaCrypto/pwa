import { redisCredentials } from "@/lib/intents/guard";

/** Records gas top-ups for the daily caps, and serializes sends behind one lock. */
export interface GasLedger {
  userSendsToday(userId: string): Promise<number>;
  globalWeiToday(): Promise<bigint>;
  record(userId: string, amountWei: bigint): Promise<void>;
  /**
   * Runs `fn` while holding the single drip lock, waiting for it if another
   * send holds it. One lock for everyone prevents a double send to the same
   * user and nonce clashes on the funding wallet; volume is low enough.
   */
  withLock<T>(fn: () => Promise<T>): Promise<T | "busy">;
}

export interface LockWait {
  timeoutMs: number;
  pollMs: number;
}

const DEFAULT_LOCK_WAIT: LockWait = { timeoutMs: 25_000, pollMs: 500 };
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
  get(key: string): Promise<string | number | null>;
  set(key: string, value: string, opts?: { nx?: boolean; px?: number }): Promise<"OK" | string | null>;
  del(key: string): Promise<number>;
  incr(key: string): Promise<number>;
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
      return BigInt((await redis.get(globalKey())) ?? 0) * WEI_PER_GWEI;
    },
    async record(userId, amountWei) {
      const user = userKey(userId);
      const global = globalKey();
      await redis.incr(user);
      await redis.expire(user, COUNTER_TTL_S);
      await redis.incrby(global, Number((amountWei + WEI_PER_GWEI - 1n) / WEI_PER_GWEI));
      await redis.expire(global, COUNTER_TTL_S);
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

let shared: Promise<GasLedger> | undefined;

/** Redis when Upstash is connected, memory otherwise. One per server instance. */
export function getGasLedger(): Promise<GasLedger> {
  shared ??= (async () => {
    const credentials = redisCredentials();
    if (!credentials) return createMemoryLedger();
    const { Redis } = await import("@upstash/redis");
    return createRedisLedger(new Redis(credentials) as unknown as RedisLike);
  })();
  return shared;
}
