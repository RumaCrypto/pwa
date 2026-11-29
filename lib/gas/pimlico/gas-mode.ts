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

/** Operations Ruma pays gas for, per user; after these the user pays gas in USDC. */
export const FREE_SPONSORED_OPS = 2;

export type GasMode = "sponsored" | "erc20";

export function gasModeFor(usedFreeOps: number): GasMode {
  return usedFreeOps < FREE_SPONSORED_OPS ? "sponsored" : "erc20";
}

export interface FreeOpsStore {
  used(userId: string): Promise<number>;
  record(userId: string): Promise<void>;
  /** Marks every free operation as used, e.g. when sponsorship is refused for this user. */
  exhaust(userId: string): Promise<void>;
}

/** Per server instance: for local work without Redis. */
export function createMemoryFreeOps(): FreeOpsStore {
  const counts = new Map<string, number>();
  return {
    async used(userId) {
      return counts.get(userId) ?? 0;
    },
    async record(userId) {
      counts.set(userId, (counts.get(userId) ?? 0) + 1);
    },
    async exhaust(userId) {
      counts.set(userId, Math.max(counts.get(userId) ?? 0, FREE_SPONSORED_OPS));
    },
  };
}

const freeOpsKey = (userId: string) => `ruma:gas:free-ops:${userId}`;

/** Exact across Vercel instances; the count never expires. */
export function createRedisFreeOps(redis: Pick<RedisLike, "get" | "incr" | "set">): FreeOpsStore {
  return {
    async used(userId) {
      return Number((await redis.get(freeOpsKey(userId))) ?? 0);
    },
    async record(userId) {
      await redis.incr(freeOpsKey(userId));
    },
    async exhaust(userId) {
      await redis.set(freeOpsKey(userId), String(FREE_SPONSORED_OPS));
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
