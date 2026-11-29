import { describe, expect, it } from "vitest";
import { createMemoryFreeOps, createRedisFreeOps, FREE_SPONSORED_OPS, gasModeFor, getFreeOpsStore } from "./gas-mode";

describe("gasModeFor", () => {
  it("sponsors the first free operations and charges USDC after", () => {
    expect(FREE_SPONSORED_OPS).toBe(2);
    expect(gasModeFor(0)).toBe("sponsored");
    expect(gasModeFor(1)).toBe("sponsored");
    expect(gasModeFor(2)).toBe("erc20");
    expect(gasModeFor(5)).toBe("erc20");
  });
});

describe("memory free ops", () => {
  it("counts recorded operations", async () => {
    const store = createMemoryFreeOps();
    await store.record("u1");
    await store.record("u1");
    expect(await store.used("u1")).toBe(2);
    expect(await store.used("u2")).toBe(0);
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
      async set(key: string, value: string) {
        data.set(key, value);
        return "OK";
      },
    };
  }

  it("records with INCR on the per-user key", async () => {
    const redis = fakeRedis();
    const store = createRedisFreeOps(redis);
    await store.record("u1");
    expect(redis.calls).toEqual(["incr:ruma:gas:free-ops:u1"]);
    expect(await store.used("u1")).toBe(1);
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
