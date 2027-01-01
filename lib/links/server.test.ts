import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAddress } from "viem";
import { linkIdFor, newSalt } from "./fingerprint";

const ID = "Uiz76cR6EAYKjFxn1L2UM4";
const ownsWallet = vi.hoisted(() => vi.fn(async () => true));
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
  userOwnsEmbeddedWallet: ownsWallet,
}));

const never = () => new Promise<never>(() => {});
const request = (token?: string) => new Request("http://localhost/api/links", { headers: token ? { authorization: `Bearer ${token}` } : {} });

/** A fresh server, as its limits and flag are read once. */
async function server({ flag = true, env = {} as Record<string, string> } = {}) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_FEATURE_REQUEST_LINKS", flag ? "true" : "");
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  const { linkRoute, linkUserRoute, readPreview } = await import("./server");
  const { createLink, listLinks, readLink, verifyLink } = await import("./handler");
  return {
    allowed: () => linkRoute(async (deps) => ({ status: 200, body: { allowed: await deps.allowVerify() } })),
    readUnlimited: () => linkRoute((deps) => readLink(ID, deps)),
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
  ownsWallet.mockClear();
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

  describe("as the app calls them", () => {
    /** The real routes, on a fresh server. */
    async function routes(limits = "") {
      await server({ env: { REQUEST_LINKS_LIMITS: limits } });
      const all = await import("@/app/api/links/route");
      const { POST: cancel } = await import("@/app/api/links/[id]/cancel/route");
      const { POST: verify } = await import("@/app/api/links/[id]/verify/route");
      const params = { params: Promise.resolve({ id: ID }) };
      const post = (headers: Record<string, string>, body: unknown = {}) =>
        new Request("http://localhost/api/links", { method: "POST", headers, body: JSON.stringify(body) });
      const signed = { authorization: "Bearer good" };
      return {
        create: () => {
          const fields = { address: getAddress(`0x${"c3".repeat(20)}`), units: 20_000_000n, name: "Mario", salt: newSalt() };
          return all.POST(post(signed, { ...fields, id: linkIdFor(fields), units: "20000000", language: "es" }));
        },
        list: () => all.GET(request("good")),
        cancel: () => cancel(post(signed), params),
        verify: (ip: string) => verify(post({ "x-forwarded-for": ip }), params),
      };
    }
    let log: ReturnType<typeof vi.spyOn>;
    beforeEach(() => void (log = vi.spyOn(console, "log").mockImplementation(() => {})));

    it.each(["create", "list", "cancel"] as const)("stop one person who repeats: %s, before asking Privy about the wallet", async (name) => {
      const s = await routes(`${name}=2`);
      for (let i = 0; i < 2; i++) expect((await s[name]()).status).not.toBe(429);
      const asked = ownsWallet.mock.calls.length;
      log.mockClear();
      await expectAnswer(s[name](), 429, { error: "rate-limited" });
      expect(ownsWallet).toHaveBeenCalledTimes(asked);
      expect(log.mock.calls).toEqual([[`{"tag":"links","event":"limited","limit":"${name}"}`]]);
    });

    it("stop one IP that repeats checks, without using up its reads", async () => {
      const s = await routes("ip=2");
      for (let i = 0; i < 2; i++) await expectAnswer(s.verify("1.1.1.1"), 404, { error: "not-found" });
      log.mockClear();
      await expectAnswer(s.verify("1.1.1.1"), 429, { error: "rate-limited" });
      expect(log.mock.calls).toEqual([['{"tag":"links","event":"limited","limit":"ip"}']]);
      expect((await s.verify("2.2.2.2")).status).toBe(404);
      const { GET } = await import("@/app/api/links/[id]/route");
      const read = new Request(`http://localhost/api/links/${ID}`, { headers: { "x-forwarded-for": "1.1.1.1" } });
      expect((await GET(read, { params: Promise.resolve({ id: ID }) })).status).toBe(404);
    });

    it("never stop normal use: two tabs that list every 10 seconds, and 500 checks a minute from one carrier", async () => {
      const s = await routes();
      for (let i = 0; i < 12; i++) expect((await s.list()).status).toBe(200);
      for (let i = 0; i < 500; i++) expect((await s.verify("1.1.1.1")).status).toBe(404);
    });
  });

  it("the verify route counts its checks on Base by IP", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    await server({ env: { REQUEST_LINKS_LIMITS: "verifyIp=1" } });
    const handler = await import("./handler");
    vi.spyOn(handler, "verifyLink").mockImplementation(async (_id, _body, deps) => ({ status: 200, body: { allowed: await deps.allowVerify() } }));
    const { POST } = await import("@/app/api/links/[id]/verify/route");
    const from = (ip: string) =>
      POST(new Request("http://localhost", { method: "POST", headers: { "x-forwarded-for": ip } }), { params: Promise.resolve({ id: ID }) });
    await expectAnswer(from("1.1.1.1"), 200, { allowed: true });
    await expectAnswer(from("1.1.1.1"), 200, { allowed: false });
    await expectAnswer(from("2.2.2.2"), 200, { allowed: true });
  });

  it("log each request a limit stops, the total cap on checks included", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const s = await server({ env: { REQUEST_LINKS_LIMITS: "read=1,attempt=1,verify=1" } });
    for (let i = 0; i < 2; i++) await s.read();
    for (let i = 0; i < 2; i++) await s.attempt("good");
    for (let i = 0; i < 2; i++) await expectAnswer(s.allowed(), 200, { allowed: i === 0 });
    expect(log.mock.calls.map(([line]) => line)).toEqual([
      '{"tag":"links","event":"limited","limit":"read","link":"Uiz76c"}',
      '{"tag":"links","event":"limited","limit":"attempt"}',
      '{"tag":"links","event":"limited","limit":"verify"}',
    ]);
    expect(console.error).not.toHaveBeenCalled();
  });

  it.each([
    ["connect", async () => Promise.reject(new Error("redis://user:s3cret@host"))],
    ["get", async () => ({ eval: async () => Promise.reject(new Error("redis://user:s3cret@host")), exists: async () => 0 })],
  ])("log a Redis failure once, with the operation: %s", async (op, get) => {
    const s = await server();
    redis.url = "redis://unused";
    redis.get = get;
    await expectAnswer(s.readUnlimited(), 503, { error: "unavailable" });
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(JSON.parse(vi.mocked(console.error).mock.lastCall![0])).toEqual({ tag: "links", event: "redis_error", op, error: "Error", ms: expect.any(Number) });
  });

  it("answer the same when logging fails", async () => {
    vi.mocked(console.error).mockImplementation(() => {
      throw new Error("EPIPE");
    });
    redis.url = "redis://unused";
    redis.get = () => Promise.reject(new Error("ECONNREFUSED"));
    const s = await server();
    await expectAnswer(s.read(), 503, { error: "unavailable" });
    expect(await s.preview(ID)).toBeNull();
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
        expect(JSON.parse(vi.mocked(console.error).mock.lastCall![0])).toMatchObject({ tag: "links", event: "redis_error", op: expect.any(String), error: "DeadlineError", ms: 4_000 });
      }
    });
  });
});
