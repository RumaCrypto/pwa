import type { Address, Hex } from "viem";
import { getRedis, redisUrl } from "../redis";
import type { LinkRecord } from "./rules";
import { createMemoryLinkStore } from "./store-memory";
import { createRedisLinkStore } from "./store-redis";

/** Times are in seconds, like USDC's own `validBefore`. */
export interface LinkAttempt {
  wallet: Address;
  fromBlock: bigint;
  validBefore: number;
  createdAt: number;
}

export type NewLink = Pick<LinkRecord, "id" | "userId" | "address" | "units" | "name" | "note" | "salt" | "language">;

export interface LinkSnapshot {
  /** Its `id` is the one looked up, whatever the stored data says. */
  record: LinkRecord;
  /** The stored data was altered and can't be parsed: don't use the rest. */
  unreadable?: true;
  ownerBlocked: boolean;
  attempts: LinkAttempt[];
  /** The store's clock, in ms. */
  now: number;
}

export type CreateResult = "created" | "exists" | "taken" | "open-limit" | "daily-limit" | "blocked";
export type AttemptRefusal = "missing" | "closed" | "blocked" | "full";
export type CancelResult = "cancelled" | "completed" | "expired" | "not-owner" | "missing";

/** Every change is atomic, and expiry follows the store's clock. */
export interface LinkStore {
  /** "exists" when the same person already created it; that uses no limit. */
  create(link: NewLink, limits: { open: number; daily: number }): Promise<CreateResult>;
  get(id: string): Promise<LinkSnapshot | null>;
  /** Newest first, 50 at most. */
  list(userId: string): Promise<LinkSnapshot[]>;
  /** A wallet's repeated attempt keeps its oldest `fromBlock`. */
  addAttempt(id: string, attempt: Pick<LinkAttempt, "wallet" | "fromBlock">): Promise<{ ok: true; attempt: LinkAttempt } | { ok: false; reason: AttemptRefusal }>;
  /** False when it was already gone, or the wallet has tried again since. */
  dropAttempt(id: string, attempt: LinkAttempt): Promise<boolean>;
  cancel(id: string, userId: string): Promise<CancelResult>;
  /** Wins over cancelled and expired; false when already completed or missing. `paidAt` is in seconds. */
  complete(id: string, paid: { txHash: Hex; paidAt: number }): Promise<boolean>;
  /** True for one caller every 5 seconds. */
  claimVerify(id: string): Promise<boolean>;
  disabled(): Promise<boolean>;
}

// On globalThis because in dev, pages and API routes are bundled apart.
const shared = globalThis as typeof globalThis & { rumaLinkStore?: LinkStore };

/** Redis when REDIS_URL is set; memory only for local work; null in production without Redis. */
export async function getLinkStore(env: Record<string, string | undefined> = process.env): Promise<LinkStore | null> {
  const url = redisUrl(env);
  if (url) return createRedisLinkStore(await getRedis(url));
  if (env.VERCEL_ENV === "production") return null;
  return (shared.rumaLinkStore ??= createMemoryLinkStore());
}
