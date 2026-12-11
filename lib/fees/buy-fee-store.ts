import type { Hex } from "viem";
import { getRedis, redisUrl } from "@/lib/redis";
import { parseSignedAuthorization, serializeSignedAuthorization, type SignedAuthorization } from "./buy-fee-authorization";

export type BuyFeeStatus = "pending" | "collected" | "dropped";

export interface BuyFeeRecord {
  /** The p2p.me order id, as a decimal string. */
  orderId: string;
  userId: string;
  auth: SignedAuthorization;
  status: BuyFeeStatus;
  txHash?: Hex;
  /** When `txHash` was sent, in seconds, while its outcome is unknown. */
  sentAt?: number;
  /** Fee transactions that reverted. */
  reverts?: number;
}

export type BuyFeePatch = Partial<Pick<BuyFeeRecord, "status" | "txHash" | "sentAt" | "reverts">>;

export interface BuyFeeStore {
  /** Saves a new record; false, changing nothing, when the order already has one. */
  add(record: BuyFeeRecord): Promise<boolean>;
  get(orderId: string): Promise<BuyFeeRecord | null>;
  setStatus(orderId: string, status: BuyFeeStatus, txHash?: Hex): Promise<void>;
  update(orderId: string, patch: BuyFeePatch): Promise<void>;
  /** Every record still to collect. */
  pending(): Promise<BuyFeeRecord[]>;
  /** Takes the order's collect lock for `ms`; false when someone else holds it. */
  lock(orderId: string, ms: number): Promise<boolean>;
  unlock(orderId: string): Promise<void>;
}

/** The slice of a Redis client the store uses. */
export interface BuyFeeRedis {
  get(key: string): Promise<unknown>;
  set(key: string, value: string, opts?: { nx?: boolean; px?: number }): Promise<unknown>;
  del(key: string): Promise<number>;
  sadd(key: string, member: string): Promise<number>;
  srem(key: string, member: string): Promise<number>;
  smembers(key: string): Promise<string[]>;
}

const PENDING = "ruma:buyfee:pending";
const keyOf = (orderId: string) => `ruma:buyfee:${orderId}`;
const lockOf = (orderId: string) => `ruma:buyfee-lock:${orderId}`;

const encode = (record: BuyFeeRecord) => JSON.stringify({ ...record, auth: serializeSignedAuthorization(record.auth) });

function decode(raw: unknown): BuyFeeRecord | null {
  // Values are stored as JSON strings; an object is accepted as already parsed.
  const value = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!value || typeof value !== "object") return null;
  const r = value as Record<string, unknown>;
  const auth = parseSignedAuthorization(r.auth);
  if (!auth || typeof r.orderId !== "string" || typeof r.userId !== "string") return null;
  if (r.status !== "pending" && r.status !== "collected" && r.status !== "dropped") return null;
  return {
    orderId: r.orderId,
    userId: r.userId,
    auth,
    status: r.status,
    ...(typeof r.txHash === "string" ? { txHash: r.txHash as Hex } : {}),
    ...(typeof r.sentAt === "number" ? { sentAt: r.sentAt } : {}),
    ...(typeof r.reverts === "number" ? { reverts: r.reverts } : {}),
  };
}

export function createRedisBuyFeeStore(redis: BuyFeeRedis): BuyFeeStore {
  const get = async (orderId: string) => decode(await redis.get(keyOf(orderId)));
  const update = async (orderId: string, patch: BuyFeePatch) => {
    const record = await get(orderId);
    if (!record) return;
    const next = { ...record, ...patch };
    await redis.set(keyOf(orderId), encode(next));
    if (next.status === "pending") await redis.sadd(PENDING, orderId);
    else await redis.srem(PENDING, orderId);
  };
  return {
    async add(record) {
      const added = await redis.set(keyOf(record.orderId), encode(record), { nx: true });
      if (added !== "OK") return false;
      if (record.status === "pending") await redis.sadd(PENDING, record.orderId);
      return true;
    },
    get,
    setStatus: (orderId, status, txHash) => update(orderId, { status, ...(txHash ? { txHash } : {}) }),
    update,
    async pending() {
      const ids = await redis.smembers(PENDING);
      const records = await Promise.all(ids.map(get));
      return records.filter((r): r is BuyFeeRecord => r !== null && r.status === "pending");
    },
    async lock(orderId, ms) {
      return (await redis.set(lockOf(orderId), "1", { nx: true, px: ms })) === "OK";
    },
    async unlock(orderId) {
      await redis.del(lockOf(orderId));
    },
  };
}

/** The same store over a Map: for tests and local work. */
export function createMemoryBuyFeeRedis(): BuyFeeRedis {
  const values = new Map<string, string>();
  const sets = new Map<string, Set<string>>();
  const setOf = (key: string) => sets.get(key) ?? sets.set(key, new Set()).get(key)!;
  return {
    async get(key) {
      return values.get(key) ?? null;
    },
    async set(key, value, opts) {
      if (opts?.nx && values.has(key)) return null;
      values.set(key, value);
      return "OK";
    },
    async del(key) {
      return values.delete(key) ? 1 : 0;
    },
    async sadd(key, member) {
      const set = setOf(key);
      const had = set.has(member);
      set.add(member);
      return had ? 0 : 1;
    },
    async srem(key, member) {
      return setOf(key).delete(member) ? 1 : 0;
    },
    async smembers(key) {
      return [...setOf(key)];
    },
  };
}

let shared: Promise<BuyFeeStore> | undefined;
let sharedMemory: BuyFeeStore | undefined;

/**
 * Redis when REDIS_URL is set. Memory only for local work: in production
 * a record kept by one instance would never be collected by another, so
 * there it is null.
 */
export async function getBuyFeeStore(env: Record<string, string | undefined> = process.env): Promise<BuyFeeStore | null> {
  const url = redisUrl(env);
  if (url) {
    shared ??= getRedis(url)
      .then((client) =>
        createRedisBuyFeeStore({
          get: (key) => client.get(key),
          set: (key, value, opts) =>
            client.set(key, value, { ...(opts?.nx ? { NX: true } : {}), ...(opts?.px ? { PX: opts.px } : {}) } as never),
          del: (key) => client.del(key).then(Number),
          sadd: (key, member) => client.sAdd(key, member).then(Number),
          srem: (key, member) => client.sRem(key, member).then(Number),
          smembers: (key) => client.sMembers(key),
        }),
      )
      .catch((error: unknown) => {
        shared = undefined;
        throw error;
      });
    return shared;
  }
  if (env.VERCEL_ENV === "production") return null;
  return (sharedMemory ??= createRedisBuyFeeStore(createMemoryBuyFeeRedis()));
}
