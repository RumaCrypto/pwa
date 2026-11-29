import { describe, expect, it } from "vitest";
import { createMemoryLedger, createRedisLedger, ledgerKind, type GasLedger } from "./ledger";
import type { RedisLike } from "@/lib/gas/pimlico/gas-mode";

const fastLock = { timeoutMs: 1000, pollMs: 5 };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The subset of Upstash's client the ledger uses, over a Map. */
function fakeRedis() {
  const store = new Map<string, string>();
  const calls: { method: string; args: unknown[] }[] = [];
  const redis: RedisLike = {
    async get(key) {
      calls.push({ method: "get", args: [key] });
      return store.get(key) ?? null;
    },
    async set(key, value, opts) {
      calls.push({ method: "set", args: [key, value, opts] });
      if (opts?.nx && store.has(key)) return null;
      store.set(key, value);
      return "OK";
    },
    async del(key) {
      calls.push({ method: "del", args: [key] });
      return store.delete(key) ? 1 : 0;
    },
    async incr(key) {
      calls.push({ method: "incr", args: [key] });
      const next = Number(store.get(key) ?? 0) + 1;
      store.set(key, String(next));
      return next;
    },
    async decr(key) {
      calls.push({ method: "decr", args: [key] });
      const next = Number(store.get(key) ?? 0) - 1;
      store.set(key, String(next));
      return next;
    },
    async incrby(key, by) {
      calls.push({ method: "incrby", args: [key, by] });
      const next = Number(store.get(key) ?? 0) + by;
      store.set(key, String(next));
      return next;
    },
    async expire(key, seconds) {
      calls.push({ method: "expire", args: [key, seconds] });
      return 1;
    },
  };
  return { redis, store, calls };
}

function sharedLedgerBehaviour(name: string, make: () => GasLedger) {
  describe(name, () => {
    it("counts each user's sends and the wei sent by everyone", async () => {
      const ledger = make();
      await ledger.record("u1", 10_000_000_000n);
      await ledger.record("u1", 10_000_000_000n);
      expect(await ledger.userSendsToday("u1")).toBe(2);
      expect(await ledger.userSendsToday("u2")).toBe(0);
      expect(await ledger.globalWeiToday()).toBe(20_000_000_000n);
    });

    it("runs a second locked call only after the first has finished", async () => {
      const ledger = make();
      const events: string[] = [];
      const first = ledger.withLock(async () => {
        events.push("first:start");
        await sleep(30);
        events.push("first:end");
        return 1;
      });
      const second = ledger.withLock(async () => {
        events.push("second:start");
        return 2;
      });
      expect(await Promise.all([first, second])).toEqual([1, 2]);
      expect(events).toEqual(["first:start", "first:end", "second:start"]);
    });

    it("remembers that a user has had their free top-up", async () => {
      const ledger = make();
      expect(await ledger.freeTopUpUsed("u1")).toBe(false);
      await ledger.markFreeTopUpUsed("u1");
      expect(await ledger.freeTopUpUsed("u1")).toBe(true);
      expect(await ledger.freeTopUpUsed("u2")).toBe(false);
    });

    it("spends a credit once and only when there is one", async () => {
      const ledger = make();
      expect(await ledger.consumeCredit("u1")).toBe(false);
      await ledger.addCredit("u1");
      expect(await ledger.credits("u1")).toBe(1);
      expect(await ledger.consumeCredit("u1")).toBe(true);
      expect(await ledger.credits("u1")).toBe(0);
      expect(await ledger.consumeCredit("u1")).toBe(false);
    });

    it("keeps one pending charge per user until it is cleared", async () => {
      const ledger = make();
      const pending = { from: "0x65a1501669943F82A8FFf66AE419CBfF03934ba5" as const, nonce: `0x${"ab".repeat(32)}` as const, validBefore: "1800000600" };
      expect(await ledger.pendingCharge("u1")).toBeNull();
      await ledger.setPendingCharge("u1", pending);
      expect(await ledger.pendingCharge("u1")).toEqual(pending);
      expect(await ledger.pendingCharge("u2")).toBeNull();
      await ledger.clearPendingCharge("u1");
      expect(await ledger.pendingCharge("u1")).toBeNull();
    });

    it("releases the lock when the locked call throws", async () => {
      const ledger = make();
      await expect(ledger.withLock(async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
      expect(await ledger.withLock(async () => "again")).toBe("again");
    });
  });
}

sharedLedgerBehaviour("createMemoryLedger", () => createMemoryLedger(Date.now, fastLock));
sharedLedgerBehaviour("createRedisLedger", () => createRedisLedger(fakeRedis().redis, Date.now, fastLock));

describe("createMemoryLedger", () => {
  it("forgets sends older than 24 hours", async () => {
    let t = 1_000_000;
    const ledger = createMemoryLedger(() => t, fastLock);
    await ledger.record("u1", 5n);
    t += 24 * 60 * 60 * 1000 + 1;
    expect(await ledger.userSendsToday("u1")).toBe(0);
    expect(await ledger.globalWeiToday()).toBe(0n);
  });

  it("never forgets the free top-up, unlike the daily counters", async () => {
    let t = 1_000_000;
    const ledger = createMemoryLedger(() => t, fastLock);
    await ledger.markFreeTopUpUsed("u1");
    t += 24 * 60 * 60 * 1000 + 1;
    expect(await ledger.freeTopUpUsed("u1")).toBe(true);
  });

  it("gives up with busy when the lock is held past the wait timeout", async () => {
    const ledger = createMemoryLedger(Date.now, { timeoutMs: 20, pollMs: 5 });
    const slow = ledger.withLock(() => sleep(100));
    expect(await ledger.withLock(async () => "never")).toBe("busy");
    await slow;
  });
});

describe("createRedisLedger", () => {
  it("expires each user's daily counter and takes the lock with NX", async () => {
    const { redis, calls } = fakeRedis();
    const ledger = createRedisLedger(redis, () => Date.UTC(2026, 10, 27, 12), fastLock);
    await ledger.record("u1", 5_000_000_000n);
    expect(calls).toContainEqual({ method: "expire", args: ["ruma:gas:user:u1:2026-11-27", 172800] });
    await ledger.withLock(async () => undefined);
    const lockSet = calls.find((c) => c.method === "set" && c.args[0] === "ruma:gas:lock");
    expect(lockSet?.args[2]).toMatchObject({ nx: true, px: 60_000 });
    expect(calls).toContainEqual({ method: "del", args: ["ruma:gas:lock"] });
  });

  it("starts a new count on a new UTC day", async () => {
    const { redis } = fakeRedis();
    let t = Date.UTC(2026, 10, 27, 23, 59);
    const ledger = createRedisLedger(redis, () => t, fastLock);
    await ledger.record("u1", 5_000_000_000n);
    t = Date.UTC(2026, 10, 28, 0, 1);
    expect(await ledger.userSendsToday("u1")).toBe(0);
    expect(await ledger.globalWeiToday()).toBe(0n);
  });
});

describe("ledgerKind", () => {
  const redis = { UPSTASH_REDIS_REST_URL: "https://r.example", UPSTASH_REDIS_REST_TOKEN: "t" };

  it("uses Redis whenever it is connected", () => {
    expect(ledgerKind({ ...redis, VERCEL_ENV: "production" })).toBe("redis");
    expect(ledgerKind(redis)).toBe("redis");
  });

  it("falls back to memory outside production", () => {
    expect(ledgerKind({})).toBe("memory");
    expect(ledgerKind({ VERCEL_ENV: "preview" })).toBe("memory");
  });

  it("refuses to run in production without Redis, where each instance would keep its own caps and lock", () => {
    expect(ledgerKind({ VERCEL_ENV: "production" })).toBe("unavailable");
  });
});
