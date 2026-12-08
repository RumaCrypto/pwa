import { getRedis, redisUrl } from "@/lib/redis";

/** The slice of a Redis client the gas counters use. */
export interface RedisLike {
  get(key: string): Promise<string | number | object | null>;
  set(key: string, value: string, opts?: { nx?: boolean; px?: number }): Promise<"OK" | string | null>;
  del(key: string): Promise<number>;
  incr(key: string): Promise<number>;
  decr(key: string): Promise<number>;
  incrby(key: string, by: number): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
  sadd(key: string, member: string): Promise<number>;
  srem(key: string, member: string): Promise<number>;
  scard(key: string): Promise<number>;
  sismember(key: string, member: string): Promise<number>;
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
export type GasMode = "sponsored" | "erc20";

export function gasModeFor(usedFreeOps: number, freeOps = FREE_SPONSORED_OPS): GasMode {
  return usedFreeOps < freeOps ? "sponsored" : "erc20";
}

/**
 * Free operations counted per user operation nonce: retries of an unsent
 * operation reuse its nonce and count once; data sent outside Ruma still
 * moves the nonce, so the next one counts too.
 */
export interface FreeOpsStore {
  /** Distinct nonces given sponsored data, plus sends counted before nonces were. */
  used(userId: string): Promise<number>;
  /** Whether sponsored data was already given for `nonce`. */
  has(userId: string, nonce: string): Promise<boolean>;
  /** Records `nonce`; `added` is false when it was already there. */
  claim(userId: string, nonce: string): Promise<{ added: boolean; used: number }>;
  /** Undoes a claim whose data was not given. */
  unclaim(userId: string, nonce: string): Promise<void>;
  /** Marks every free operation as used, e.g. when sponsorship is refused for this user. */
  exhaust(userId: string): Promise<void>;
}

/** Per server instance: for local work without Redis. */
export function createMemoryFreeOps(): FreeOpsStore {
  const counts = new Map<string, number>();
  const nonces = new Map<string, Set<string>>();
  const setOf = (userId: string) => nonces.get(userId) ?? nonces.set(userId, new Set()).get(userId)!;
  const used = (userId: string) => (counts.get(userId) ?? 0) + setOf(userId).size;
  return {
    async used(userId) {
      return used(userId);
    },
    async has(userId, nonce) {
      return setOf(userId).has(nonce);
    },
    async claim(userId, nonce) {
      const added = !setOf(userId).has(nonce);
      setOf(userId).add(nonce);
      return { added, used: used(userId) };
    },
    async unclaim(userId, nonce) {
      setOf(userId).delete(nonce);
    },
    async exhaust(userId) {
      counts.set(userId, EXHAUSTED_FREE_OPS);
    },
  };
}

/** Sends counted before nonces were, or EXHAUSTED_FREE_OPS. */
const freeOpsKey = (userId: string) => `ruma:gas:free-ops:${userId}`;
const noncesKey = (userId: string) => `ruma:gas:free-ops-nonces:${userId}`;

/** Exact across Vercel instances; the counts never expire. */
export function createRedisFreeOps(redis: Pick<RedisLike, "get" | "set" | "sadd" | "srem" | "scard" | "sismember">): FreeOpsStore {
  const used = async (userId: string) => {
    const [before, nonces] = await Promise.all([redis.get(freeOpsKey(userId)), redis.scard(noncesKey(userId))]);
    return Number(before ?? 0) + nonces;
  };
  return {
    used,
    async has(userId, nonce) {
      return (await redis.sismember(noncesKey(userId), nonce)) === 1;
    },
    async claim(userId, nonce) {
      // SADD is atomic: two requests racing for the last free operation both see it counted.
      const added = (await redis.sadd(noncesKey(userId), nonce)) === 1;
      return { added, used: await used(userId) };
    },
    async unclaim(userId, nonce) {
      await redis.srem(noncesKey(userId), nonce);
    },
    async exhaust(userId) {
      await redis.set(freeOpsKey(userId), String(EXHAUSTED_FREE_OPS));
    },
  };
}

let sharedRedis: Promise<FreeOpsStore> | undefined;
let sharedMemory: FreeOpsStore | undefined;

/**
 * Redis when REDIS_URL is set. Memory is only for local work: in
 * production each instance would keep its own counts and hand out extra free
 * operations, so there it is null.
 */
export async function getFreeOpsStore(env: Record<string, string | undefined> = process.env): Promise<FreeOpsStore | null> {
  const url = redisUrl(env);
  if (url) {
    sharedRedis ??= getRedis(url).then((client) =>
      createRedisFreeOps({
        get: (key) => client.get(key),
        set: (key, value) => client.set(key, value),
        sadd: (key, member) => client.sAdd(key, member).then(Number),
        srem: (key, member) => client.sRem(key, member).then(Number),
        scard: (key) => client.sCard(key).then(Number),
        sismember: (key, member) => client.sIsMember(key, member).then(Number),
      }),
    ).catch((error: unknown) => {
      sharedRedis = undefined;
      throw error;
    });
    return sharedRedis;
  }
  if (env.VERCEL_ENV === "production") return null;
  return (sharedMemory ??= createMemoryFreeOps());
}
