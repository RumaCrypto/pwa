import { describe, expect, it } from "vitest";
import { createRedisLimiter, redisUrl } from "./redis";

describe("redisUrl", () => {
  it("reads REDIS_URL", () => {
    expect(redisUrl({ REDIS_URL: " rediss://default:p@host:6379 " })).toBe("rediss://default:p@host:6379");
  });

  it("is null when unset or blank", () => {
    expect(redisUrl({})).toBeNull();
    expect(redisUrl({ REDIS_URL: " " })).toBeNull();
  });
});

describe("createRedisLimiter", () => {
  function fakeRedis() {
    const counts = new Map<string, number>();
    const client = {
      multi() {
        let key = "";
        const chain = {
          incr(k: string) {
            key = k;
            return chain;
          },
          pExpire() {
            return chain;
          },
          async exec() {
            counts.set(key, (counts.get(key) ?? 0) + 1);
            return [counts.get(key), 1];
          },
        };
        return chain;
      },
    };
    return async () => client as never;
  }

  it("lets `limit` calls through per window, then refuses until the next one", async () => {
    let t = 0;
    const limiter = createRedisLimiter(fakeRedis(), 2, 60_000, "test", () => t);
    expect(await limiter("u1")).toBe(true);
    expect(await limiter("u1")).toBe(true);
    expect(await limiter("u1")).toBe(false);
    expect(await limiter("u2")).toBe(true);
    t = 60_000;
    expect(await limiter("u1")).toBe(true);
  });
});
