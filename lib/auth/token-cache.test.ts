import { describe, expect, it, vi } from "vitest";
import { createTokenCache, jwtExpiry } from "./token-cache";

const b64url = (value: object) => btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const jwt = (payload: object) => `${b64url({ alg: "RS256" })}.${b64url(payload)}.sig`;

describe("jwtExpiry", () => {
  it("reads exp, and null when it is missing or the token is garbage", () => {
    expect(jwtExpiry(jwt({ exp: 1800 }))).toBe(1800);
    expect(jwtExpiry(jwt({}))).toBeNull();
    expect(jwtExpiry("nope")).toBeNull();
  });
});

describe("createTokenCache", () => {
  it("reuses a token until a minute before it expires", async () => {
    let t = 0;
    let n = 0;
    const issue = vi.fn(async () => jwt({ exp: 1800, n: ++n }));
    const cache = createTokenCache(issue, () => t);
    const first = await cache.get("u1");
    t = 1_739_000;
    expect(await cache.get("u1")).toBe(first);
    t = 1_741_000;
    expect(await cache.get("u1")).not.toBe(first);
    expect(issue).toHaveBeenCalledTimes(2);
  });

  it("shares one request between concurrent callers", async () => {
    const issue = vi.fn(async () => jwt({ exp: 1800 }));
    const cache = createTokenCache(issue, () => 0);
    await Promise.all([cache.get("u1"), cache.get("u1"), cache.get("u1")]);
    expect(issue).toHaveBeenCalledTimes(1);
  });

  it("never hands one user's token to another, and forgets on clear", async () => {
    const issue = vi.fn(async () => jwt({ exp: 1800 }));
    const cache = createTokenCache(issue, () => 0);
    await cache.get("u1");
    await cache.get("u2");
    cache.clear();
    await cache.get("u2");
    expect(issue).toHaveBeenCalledTimes(3);
  });

  it("does not cache a failed issue", async () => {
    const issue = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(jwt({ exp: 1800 }));
    const cache = createTokenCache(issue, () => 0);
    await expect(cache.get("u1")).rejects.toThrow("offline");
    await expect(cache.get("u1")).resolves.toContain(".");
  });
});
