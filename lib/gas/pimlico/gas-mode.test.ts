import { describe, expect, it } from "vitest";
import {
  EXHAUSTED_FREE_OPS,
  FREE_SPONSORED_OPS,
  createMemoryFreeOps,
  createRedisFreeOps,
  gasModeFor,
  getFreeOpsStore,
  readFreeSponsoredOps,
} from "./gas-mode";

describe("gasModeFor", () => {
  it("sponsors the first free operations and charges USDC after", () => {
    expect(FREE_SPONSORED_OPS).toBe(2);
    expect(gasModeFor(0)).toBe("sponsored");
    expect(gasModeFor(1)).toBe("sponsored");
    expect(gasModeFor(2)).toBe("erc20");
    expect(gasModeFor(5)).toBe("erc20");
  });

  it("follows the configured number of free operations", () => {
    expect(gasModeFor(0, 0)).toBe("erc20");
    expect(gasModeFor(2, 3)).toBe("sponsored");
    expect(gasModeFor(3, 3)).toBe("erc20");
  });
});

describe("readFreeSponsoredOps", () => {
  it("defaults to 2 when unset or blank", () => {
    expect(readFreeSponsoredOps({})).toBe(2);
    expect(readFreeSponsoredOps({ PIMLICO_FREE_OPS: " " })).toBe(2);
  });

  it("reads a whole number from 0 to 10", () => {
    expect(readFreeSponsoredOps({ PIMLICO_FREE_OPS: "0" })).toBe(0);
    expect(readFreeSponsoredOps({ PIMLICO_FREE_OPS: "5" })).toBe(5);
    expect(readFreeSponsoredOps({ PIMLICO_FREE_OPS: "10" })).toBe(10);
  });

  it("falls back to 2 for anything else, so a typo cannot sponsor without limit", () => {
    for (const value of ["-1", "11", "1.5", "abc", "1e3"]) expect(readFreeSponsoredOps({ PIMLICO_FREE_OPS: value })).toBe(2);
  });
});

describe("memory free ops", () => {
  it("counts each nonce once, however often it is claimed", async () => {
    const store = createMemoryFreeOps();
    expect(await store.claim("u1", "0")).toEqual({ added: true, used: 1 });
    expect(await store.claim("u1", "0")).toEqual({ added: false, used: 1 });
    expect(await store.claim("u1", "1")).toEqual({ added: true, used: 2 });
    expect(await store.has("u1", "0")).toBe(true);
    expect(await store.used("u2")).toBe(0);
  });

  it("unclaim frees the nonce", async () => {
    const store = createMemoryFreeOps();
    await store.claim("u1", "0");
    await store.unclaim("u1", "0");
    expect(await store.has("u1", "0")).toBe(false);
    expect(await store.used("u1")).toBe(0);
  });

  it("exhaust uses up the free operations of a fresh user", async () => {
    const store = createMemoryFreeOps();
    await store.exhaust("u1");
    expect(await store.used("u1")).toBe(EXHAUSTED_FREE_OPS);
    expect(gasModeFor(await store.used("u1"), 10)).toBe("erc20");
  });
});

describe("redis free ops", () => {
  function fakeRedis() {
    const data = new Map<string, string | number>();
    const sets = new Map<string, Set<string>>();
    const setOf = (key: string) => sets.get(key) ?? sets.set(key, new Set()).get(key)!;
    return {
      data,
      sets,
      async get(key: string) {
        return data.get(key) ?? null;
      },
      async set(key: string, value: string) {
        data.set(key, value);
        return "OK";
      },
      async sadd(key: string, member: string) {
        const added = !setOf(key).has(member);
        setOf(key).add(member);
        return added ? 1 : 0;
      },
      async srem(key: string, member: string) {
        return setOf(key).delete(member) ? 1 : 0;
      },
      async scard(key: string) {
        return setOf(key).size;
      },
      async sismember(key: string, member: string) {
        return setOf(key).has(member) ? 1 : 0;
      },
    };
  }

  it("claims nonces in a per-user set and counts each once", async () => {
    const redis = fakeRedis();
    const store = createRedisFreeOps(redis);
    expect(await store.claim("u1", "7")).toEqual({ added: true, used: 1 });
    expect(await store.claim("u1", "7")).toEqual({ added: false, used: 1 });
    expect([...redis.sets.get("ruma:gas:free-ops-nonces:u1")!]).toEqual(["7"]);
    expect(await store.has("u1", "7")).toBe(true);
    await store.unclaim("u1", "7");
    expect(await store.used("u1")).toBe(0);
  });

  it("adds sends counted before nonces, whether Redis returns a string or a number", async () => {
    const redis = fakeRedis();
    const store = createRedisFreeOps(redis);
    await store.claim("u1", "3");
    redis.data.set("ruma:gas:free-ops:u1", "1");
    expect(await store.used("u1")).toBe(2);
    redis.data.set("ruma:gas:free-ops:u1", 1);
    expect(await store.used("u1")).toBe(2);
  });

  it("exhaust marks every free operation used, whatever the configured number", async () => {
    const redis = fakeRedis();
    const store = createRedisFreeOps(redis);
    await store.exhaust("u1");
    expect(redis.data.get("ruma:gas:free-ops:u1")).toBe(String(EXHAUSTED_FREE_OPS));
    expect(await store.used("u1")).toBe(EXHAUSTED_FREE_OPS);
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
