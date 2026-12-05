import { redisCredentials } from "@/lib/intents/guard";

/** The slice of `@upstash/redis` the gas counters use. */
export interface RedisLike {
  get(key: string): Promise<string | number | object | null>;
  set(key: string, value: string, opts?: { nx?: boolean; px?: number }): Promise<"OK" | string | null>;
  del(key: string): Promise<number>;
  incr(key: string): Promise<number>;
  decr(key: string): Promise<number>;
  incrby(key: string, by: number): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
}

/** Operations Ruma pays gas for, per user, unless PIMLICO_FREE_OPS says otherwise; after these the user pays gas in USDC. */
export const FREE_SPONSORED_OPS = 2;
/** A typo in PIMLICO_FREE_OPS must not sponsor without limit. */
export const MAX_FREE_SPONSORED_OPS = 10;
/** What `exhaust` writes: above any configurable number, so a later change cannot hand the ops back. */
export const EXHAUSTED_FREE_OPS = 1_000_000;

/** PIMLICO_FREE_OPS as a whole number from 0 to MAX_FREE_SPONSORED_OPS; blank or anything else is the default. */
export function readFreeSponsoredOps(env: Record<string, string | undefined> = process.env): number {
  const raw = env.PIMLICO_FREE_OPS?.trim();
  if (!raw) return FREE_SPONSORED_OPS;
  const value = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (Number.isInteger(value) && value <= MAX_FREE_SPONSORED_OPS) return value;
  console.warn(`PIMLICO_FREE_OPS must be a whole number from 0 to ${MAX_FREE_SPONSORED_OPS}; using ${FREE_SPONSORED_OPS}.`);
  return FREE_SPONSORED_OPS;
}
/**
 * Sponsored paymaster data Ruma hands a user before charging USDC, whatever
 * was sent: signed data alone can be sent elsewhere, so the free-op count
 * cannot be the only limit. Leaves room for retries of the free operations.
 */
export const MAX_SPONSORED_ISSUANCE = 20;

export type GasMode = "sponsored" | "erc20";

export function gasModeFor(usedFreeOps: number, issued = 0, freeOps = FREE_SPONSORED_OPS): GasMode {
  return usedFreeOps < freeOps && issued < MAX_SPONSORED_ISSUANCE ? "sponsored" : "erc20";
}

export interface FreeOpsStore {
  used(userId: string): Promise<number>;
  /** Takes one free operation before a sponsored send; returns the new count. */
  reserve(userId: string): Promise<number>;
  /** Gives back a reservation whose send was refused. */
  release(userId: string): Promise<void>;
  /** Marks every free operation as used, e.g. when sponsorship is refused for this user. */
  exhaust(userId: string): Promise<void>;
  /** How many sponsored `pm_getPaymasterData` answers the user has been given. */
  issued(userId: string): Promise<number>;
  recordIssued(userId: string): Promise<void>;
}

/** Per server instance: for local work without Redis. */
export function createMemoryFreeOps(): FreeOpsStore {
  const counts = new Map<string, number>();
  const issued = new Map<string, number>();
  return {
    async used(userId) {
      return counts.get(userId) ?? 0;
    },
    async reserve(userId) {
      const next = (counts.get(userId) ?? 0) + 1;
      counts.set(userId, next);
      return next;
    },
    async release(userId) {
      counts.set(userId, Math.max(0, (counts.get(userId) ?? 0) - 1));
    },
    async exhaust(userId) {
      counts.set(userId, EXHAUSTED_FREE_OPS);
    },
    async issued(userId) {
      return issued.get(userId) ?? 0;
    },
    async recordIssued(userId) {
      issued.set(userId, (issued.get(userId) ?? 0) + 1);
    },
  };
}

const freeOpsKey = (userId: string) => `ruma:gas:free-ops:${userId}`;
const issuedKey = (userId: string) => `ruma:gas:free-ops-issued:${userId}`;

/** Exact across Vercel instances; the counts never expire. */
export function createRedisFreeOps(redis: Pick<RedisLike, "get" | "incr" | "decr" | "set">): FreeOpsStore {
  return {
    async used(userId) {
      return Number((await redis.get(freeOpsKey(userId))) ?? 0);
    },
    async reserve(userId) {
      // Atomic: two sends racing for the last free operation get different counts.
      return redis.incr(freeOpsKey(userId));
    },
    async release(userId) {
      if ((await redis.decr(freeOpsKey(userId))) < 0) await redis.set(freeOpsKey(userId), "0");
    },
    async exhaust(userId) {
      await redis.set(freeOpsKey(userId), String(EXHAUSTED_FREE_OPS));
    },
    async issued(userId) {
      return Number((await redis.get(issuedKey(userId))) ?? 0);
    },
    async recordIssued(userId) {
      await redis.incr(issuedKey(userId));
    },
  };
}

let sharedRedis: Promise<FreeOpsStore> | undefined;
let sharedMemory: FreeOpsStore | undefined;

/**
 * Redis when Upstash is connected. Memory is only for local work: in
 * production each instance would keep its own counts and hand out extra free
 * operations, so there it is null.
 */
export async function getFreeOpsStore(env: Record<string, string | undefined> = process.env): Promise<FreeOpsStore | null> {
  const credentials = redisCredentials(env);
  if (credentials) {
    sharedRedis ??= (async () => {
      const { Redis } = await import("@upstash/redis");
      return createRedisFreeOps(new Redis(credentials) as unknown as RedisLike);
    })();
    return sharedRedis;
  }
  if (env.VERCEL_ENV === "production") return null;
  return (sharedMemory ??= createMemoryFreeOps());
}
