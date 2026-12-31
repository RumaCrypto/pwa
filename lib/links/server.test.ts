import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAddress } from "viem";
import { linkIdFor, newSalt } from "./fingerprint";
import { createLink, listLinks, readLink, verifyLink } from "./handler";

const ID = "Uiz76cR6EAYKjFxn1L2UM4";
const redis = vi.hoisted(() => ({ url: null as string | null, get: () => Promise.resolve({}) as Promise<unknown> }));
vi.mock("../redis", async (original) => ({
  ...(await original<typeof import("../redis")>()),
  redisUrl: () => redis.url,
  getRedis: () => redis.get(),
}));
vi.mock("../intents/privy-server", () => ({
  verifyPrivyToken: async (token: string) => {
    if (token === "good") return { userId: "did:privy:1" };
    throw Object.assign(new Error("x"), token === "unchecked" ? { name: "SessionCheckUnavailable" } : {});
  },
  userOwnsEmbeddedWallet: async () => true,
}));

const never = () => new Promise<never>(() => {});
const request = (token?: string) => new Request("http://localhost/api/links", { headers: token ? { authorization: `Bearer ${token}` } : {} });

/** A fresh server, as its limits and flag are read once. */
async function server({ flag = true, env = {} as Record<string, string> } = {}) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_FEATURE_REQUEST_LINKS", flag ? "true" : "");
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  const { linkRoute, linkUserRoute, readPreview } = await import("./server");
  return {
    preview: readPreview,
    read: () => linkRoute((deps) => readLink(ID, deps), (limiters) => limiters.read(ID, "1.1.1.1")),
    verify: () => linkRoute((deps) => verifyLink(ID, null, deps)),
    list: (token?: string) => linkUserRoute(request(token), (deps, userId) => listLinks(userId, deps)),
    attempt: (token?: string) => linkUserRoute(request(token), async () => ({ status: 200, body: {} }), (limiters, userId) => limiters.attempt(userId)),
    create: (body: unknown) => linkUserRoute(request("good"), (deps, userId) => createLink(body, userId, deps)),
  };
}

async function expectAnswer(answer: Response | Promise<Response>, status: number, body: unknown) {
  const response = await answer;
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual(body);
  expect(response.headers.get("cache-control")).toBe("no-store");
}

beforeEach(() => {
  redis.url = null;
  for (const name of ["VERCEL_ENV", "REQUEST_LINKS_DISABLED", "REQUEST_LINKS_LIMITS"]) vi.stubEnv(name, "");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("link routes", () => {
  it("do not exist with the flag off", async () => {
    const s = await server({ flag: false });
    for (const answer of [s.read(), s.verify(), s.list("good"), s.list()]) await expectAnswer(answer, 404, { error: "not-found" });
  });

  it("need a session where they should", async () => {
    const s = await server();
    await expectAnswer(s.list(), 401, { error: "Sign in required" });
    await expectAnswer(s.list("bad"), 401, { error: "Invalid session" });
    await expectAnswer(s.list("unchecked"), 503, { error: "unavailable" });
    await expectAnswer(s.list("good"), 200, { links: [] });
  });

  it("run the handler with the real dependencies", async () => {
    const s = await server();
    const fields = { address: getAddress(`0x${"c3".repeat(20)}`), units: 20_000_000n, name: "Mario", salt: newSalt() };
    const id = linkIdFor(fields);
    const created = await s.create({ ...fields, id, units: "20000000", language: "es" });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ link: { id, status: "open" } });
    await expectAnswer(s.read(), 404, { error: "not-found" });
  });

  it("stop a caller over the limit", async () => {
    const s = await server({ env: { REQUEST_LINKS_LIMITS: "read=1,attempt=1" } });
    await expectAnswer(s.read(), 404, { error: "not-found" });
    await expectAnswer(s.read(), 429, { error: "rate-limited" });
    await expectAnswer(s.attempt("good"), 200, {});
    await expectAnswer(s.attempt("good"), 429, { error: "rate-limited" });
  });

  it("are unavailable in production without Redis", async () => {
    const s = await server({ env: { VERCEL_ENV: "production" } });
    for (const answer of [s.read(), s.verify(), s.list("good")]) await expectAnswer(answer, 503, { error: "unavailable" });
  });

  it("give a preview only of a link that exists, with the flag on", async () => {
    const s = await server();
    const fields = { address: getAddress(`0x${"c3".repeat(20)}`), units: 20_000_000n, name: "Mario", salt: newSalt() };
    const id = linkIdFor(fields);
    await s.create({ ...fields, id, units: "20000000", language: "pt" });
    expect(await s.preview(id)).toMatchObject({ language: "pt", link: { status: "open", name: "Mario" } });
    expect(await s.preview(ID)).toBeNull();
    expect(await (await server({ flag: false })).preview(id)).toBeNull();
  });

  it("have no preview in production without Redis", async () => {
    expect(await (await server({ env: { VERCEL_ENV: "production" } })).preview(ID)).toBeNull();
  });

  it("don't ask Redis to preview what isn't an id", async () => {
    redis.url = "redis://unused";
    redis.get = vi.fn(never);
    expect(await (await server()).preview("x".repeat(500))).toBeNull();
    expect(redis.get).not.toHaveBeenCalled();
  });

  it("ask Redis once for a robot that repeats a preview, and alert once; the page always asks", async () => {
    vi.useFakeTimers();
    redis.url = "redis://unused";
    const altered = [ID, Object.entries({ userId: "u", units: "x" }).flat(), 0, [], 1];
    const run = vi.fn(async () => altered);
    redis.get = async () => ({ eval: run, exists: async () => 0, multi: () => ({ incr: () => ({ pExpire: () => ({ exec: async () => [1] }) }) }) });
    const s = await server();
    expect(await Promise.all([s.preview(ID), s.preview(ID)])).toEqual([null, null]);
    await s.preview(ID);
    expect(run).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledTimes(1);
    for (let i = 2; i < 4; i++) {
      await expectAnswer(s.read(), 409, { error: "tampered" });
      expect(run).toHaveBeenCalledTimes(i);
    }
    await vi.advanceTimersByTimeAsync(5_000);
    await s.preview(ID);
    expect(run).toHaveBeenCalledTimes(4);
  });

  it("have no preview when Redis refuses the connection", async () => {
    redis.url = "redis://unused";
    redis.get = () => Promise.reject(new Error("ECONNREFUSED"));
    expect(await (await server()).preview(ID)).toBeNull();
  });

  it("wait for a preview 4 seconds in total, even if each step is slow", async () => {
    redis.url = "redis://unused";
    const slow = <T,>(value: T) => () => new Promise<T>((resolve) => setTimeout(() => resolve(value), 3_000));
    redis.get = slow({ eval: never, exists: slow(0) });
    const s = await server();
    vi.useFakeTimers();
    let answer: unknown;
    void s.preview(ID).then((preview) => (answer = preview));
    await vi.advanceTimersByTimeAsync(3_900);
    expect(answer).toBeUndefined();
    await vi.advanceTimersByTimeAsync(200);
    expect(answer).toBeNull();
  });

  describe.each<[string, () => Promise<unknown>]>([
    ["never connects", never],
    ["never answers a command", async () => ({ eval: never, exists: never, set: never, multi: () => ({ incr: () => ({ pExpire: () => ({ exec: never }) }) }) })],
    // The limiter answers, so the store is what hangs.
    ["stops answering after the limiter", async () => ({ eval: never, exists: never, set: never, multi: () => ({ incr: () => ({ pExpire: () => ({ exec: async () => [1] }) }) }) })],
  ])("when Redis %s", (_name, get) => {
    it("answer 503 in 4 seconds and leave no timer", async () => {
      redis.url = "redis://unused";
      redis.get = get;
      const s = await server();
      vi.useFakeTimers();
      for (const call of [s.read, s.verify, () => s.list("good")]) {
        let done = false;
        const answer = call().finally(() => (done = true));
        await vi.advanceTimersByTimeAsync(3_900);
        expect(done).toBe(false);
        await vi.advanceTimersByTimeAsync(200);
        expect(done).toBe(true);
        await expectAnswer(answer, 503, { error: "unavailable" });
        expect(vi.getTimerCount()).toBe(0);
        expect(JSON.parse(vi.mocked(console.error).mock.lastCall![0])).toMatchObject({ tag: "links", event: "failed", error: "DeadlineError" });
      }
    });
  });
});
