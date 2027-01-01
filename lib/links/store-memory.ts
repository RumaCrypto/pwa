import { ATTEMPT_TTL_SECONDS, DAY_MS, DELETE_AFTER_MS, LINK_TTL_MS, MAX_ATTEMPTS, MAX_LISTED, VERIFY_CLAIM_MS } from "./keys";
import type { LinkRecord } from "./rules";
import type { LinkAttempt, LinkSnapshot, LinkStore } from "./store";

/** What the admin script does straight in Redis. */
export interface MemoryLinkStore extends LinkStore {
  block(id: string): void;
  blockUser(userId: string): void;
  setDisabled(on: boolean): void;
}

/** For tests and local work. No method awaits, so each one is atomic. */
export function createMemoryLinkStore(now: () => number = Date.now): MemoryLinkStore {
  /** In creation order. */
  const links = new Map<string, { record: LinkRecord; attempts: Map<string, LinkAttempt> }>();
  const blockedUsers = new Set<string>();
  const claims = new Map<string, number>();
  let off = false;

  const find = (id: string) => {
    const link = links.get(id);
    if (link && now() >= link.record.expiresAt + DELETE_AFTER_MS) links.delete(id);
    return links.get(id);
  };
  const isOpen = (record: LinkRecord) => record.status === "open" && now() < record.expiresAt;
  const snapshot = (id: string): LinkSnapshot | null => {
    const link = find(id);
    if (!link) return null;
    return {
      record: { ...link.record },
      ownerBlocked: blockedUsers.has(link.record.userId),
      attempts: [...link.attempts.values()].map((attempt) => ({ ...attempt })),
      now: now(),
    };
  };

  return {
    async create({ id, userId, address, units, name, note, salt, language }, limits) {
      const existing = find(id);
      if (existing) return existing.record.userId === userId ? "exists" : "taken";
      if (blockedUsers.has(userId)) return "blocked";
      const own = [...links.values()].map((link) => link.record).filter((record) => record.userId === userId);
      if (own.filter(isOpen).length >= limits.open) return "open-limit";
      const createdAt = now();
      if (own.filter((record) => record.createdAt > createdAt - DAY_MS).length >= limits.daily) return "daily-limit";
      const record: LinkRecord = {
        id, userId, address, units, name, ...(note && { note }), salt, language,
        createdAt, expiresAt: createdAt + LINK_TTL_MS, status: "open", blocked: false,
      };
      links.set(id, { record, attempts: new Map() });
      return "created";
    },
    async get(id) {
      return snapshot(id);
    },
    async list(userId) {
      return [...links.keys()]
        .reverse()
        .map(snapshot)
        .filter((each): each is LinkSnapshot => each?.record.userId === userId)
        .slice(0, MAX_LISTED);
    },
    async addAttempt(id, { wallet, fromBlock }) {
      const link = find(id);
      if (!link) return { ok: false, reason: "missing" };
      if (link.record.blocked || blockedUsers.has(link.record.userId)) return { ok: false, reason: "blocked" };
      if (!isOpen(link.record)) return { ok: false, reason: "closed" };
      const old = link.attempts.get(wallet);
      if (!old && link.attempts.size >= MAX_ATTEMPTS) return { ok: false, reason: "full" };
      const createdAt = Math.floor(now() / 1_000);
      const attempt: LinkAttempt = {
        wallet,
        fromBlock: old && old.fromBlock < fromBlock ? old.fromBlock : fromBlock,
        validBefore: createdAt + ATTEMPT_TTL_SECONDS,
        createdAt,
      };
      link.attempts.set(wallet, attempt);
      return { ok: true, attempt: { ...attempt } };
    },
    async dropAttempt(id, { wallet, validBefore }) {
      const attempts = find(id)?.attempts;
      return attempts?.get(wallet)?.validBefore === validBefore && attempts.delete(wallet);
    },
    async cancel(id, userId) {
      const record = find(id)?.record;
      if (!record) return "missing";
      if (record.userId !== userId) return "not-owner";
      if (record.status !== "open") return record.status;
      if (!isOpen(record)) return "expired";
      record.status = "cancelled";
      return "cancelled";
    },
    async complete(id, { txHash, paidAt }) {
      const record = find(id)?.record;
      if (!record || record.status === "completed") return false;
      Object.assign(record, { status: "completed", txHash, completedAt: paidAt * 1_000 });
      return true;
    },
    async claimVerify(id) {
      if (now() < (claims.get(id) ?? -Infinity)) return false;
      claims.set(id, now() + VERIFY_CLAIM_MS);
      return true;
    },
    async disabled() {
      return off;
    },
    block(id) {
      const link = find(id);
      if (link) link.record.blocked = true;
    },
    blockUser(userId) {
      blockedUsers.add(userId);
    },
    setDisabled(on) {
      off = on;
    },
  };
}
