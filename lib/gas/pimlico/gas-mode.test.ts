import { describe, expect, it } from "vitest";
import { createMemoryFreeOps, createRedisFreeOps, FREE_SPONSORED_OPS, MAX_SPONSORED_ISSUANCE, gasModeFor, getFreeOpsStore } from "./gas-mode";

describe("gasModeFor", () => {
  it("sponsors the first free operations and charges USDC after", () => {
    expect(FREE_SPONSORED_OPS).toBe(2);
    expect(gasModeFor(0)).toBe("sponsored");
    expect(gasModeFor(1)).toBe("sponsored");
    expect(gasModeFor(2)).toBe("erc20");
    expect(gasModeFor(5)).toBe("erc20");
  });

  it("charges USDC once Ruma has issued too much sponsored paymaster data, whatever was sent", () => {
    expect(MAX_SPONSORED_ISSUANCE).toBe(6);
    expect(gasModeFor(0, 5)).toBe("sponsored");
    expect(gasModeFor(0, 6)).toBe("erc20");
  });
});

describe("memory free ops", () => {
  it("reserves operations, returning the new count", async () => {
    const store = createMemoryFreeOps();
    expect(await store.reserve("u1")).toBe(1);
    expect(await store.reserve("u1")).toBe(2);
    expect(await store.used("u1")).toBe(2);
    expect(await store.used("u2")).toBe(0);
  });

  it("releases a reservation, never below zero", async () => {
    const store = createMemoryFreeOps();
    await store.reserve("u1");
    await store.release("u1");
    await store.release("u1");
    expect(await store.used("u1")).toBe(0);
  });

  it("counts issued sponsored paymaster data per user", async () => {
    const store = createMemoryFreeOps();
    await store.recordIssued("u1");
    await store.recordIssued("u1");
    expect(await store.issued("u1")).toBe(2);
    expect(await store.issued("u2")).toBe(0);
  });

  it("exhaust uses up the free operations of a fresh user", async () => {
    const store = createMemoryFreeOps();
    await store.exhaust("u1");
    expect(await store.used("u1")).toBe(FREE_SPONSORED_OPS);
  });
});

describe("redis free ops", () => {
  function fakeRedis() {
    const data = new Map<string, string | number>();
    const calls: string[] = [];
    return {
      data,
      calls,
      async get(key: string) {
        return data.get(key) ?? null;
      },
      async incr(key: string) {
        calls.push(`incr:${key}`);
        const next = Number(data.get(key) ?? 0) + 1;
        data.set(key, next);
        return next;
      },
      async decr(key: string) {
        calls.push(`decr:${key}`);
        const next = Number(data.get(key) ?? 0) - 1;
        data.set(key, next);
        return next;
      },
      async set(key: string, value: string) {
        data.set(key, value);
        return "OK";
      },
    };
  }

  it("reserves with INCR on the per-user key and returns the new count", async () => {
    const redis = fakeRedis();
    const store = createRedisFreeOps(redis);
    expect(await store.reserve("u1")).toBe(1);
    expect(redis.calls).toEqual(["incr:ruma:gas:free-ops:u1"]);
    expect(await store.used("u1")).toBe(1);
  });

  it("releases with DECR, and floors the count at zero", async () => {
    const redis = fakeRedis();
    const store = createRedisFreeOps(redis);
    await store.reserve("u1");
    await store.release("u1");
    expect(await store.used("u1")).toBe(0);
    await store.release("u1");
    expect(await store.used("u1")).toBe(0);
  });

  it("counts issued paymaster data under its own key", async () => {
    const redis = fakeRedis();
    const store = createRedisFreeOps(redis);
    await store.recordIssued("u1");
    expect(redis.calls).toEqual(["incr:ruma:gas:free-ops-issued:u1"]);
    expect(await store.issued("u1")).toBe(1);
    expect(await store.used("u1")).toBe(0);
  });

  it("reads the count whether Redis returns a string or a number", async () => {
    const redis = fakeRedis();
    const store = createRedisFreeOps(redis);
    redis.data.set("ruma:gas:free-ops:u1", "2");
    expect(await store.used("u1")).toBe(2);
    redis.data.set("ruma:gas:free-ops:u1", 2);
    expect(await store.used("u1")).toBe(2);
  });

  it("exhaust sets the key to the free limit", async () => {
    const redis = fakeRedis();
    const store = createRedisFreeOps(redis);
    await store.exhaust("u1");
    expect(redis.data.get("ruma:gas:free-ops:u1")).toBe(String(FREE_SPONSORED_OPS));
    expect(await store.used("u1")).toBe(FREE_SPONSORED_OPS);
  });
});

describe("getFreeOpsStore", () => {
  it("is unavailable in production without Redis", async () => {
    expect(await getFreeOpsStore({ VERCEL_ENV: "production" })).toBeNull();
  });

  it("falls back to memory outside production", async () => {
    expect(await getFreeOpsStore({})).not.toBeNull();
  });
});
