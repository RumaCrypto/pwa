import { beforeEach, describe, expect, it, vi } from "vitest";
import { SPONSORSHIP_TTL_MS, cachedSponsorship, fetchSponsorship, loadSponsorship, resetSponsorshipCache } from "./sponsorship";

const OP_USDT0 = "0x01bFF41798a0BcF287b996046Ca68b395DbC1071";

const answer = (body: unknown) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });

describe("fetchSponsorship", () => {
  it("asks /api/aa/rpc on each network with the session", async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) =>
      answer({ jsonrpc: "2.0", id: 1, result: { tokens: String(url).includes("network=op") ? [OP_USDT0] : [] } }),
    );
    expect(await fetchSponsorship("tok", fetchImpl as typeof fetch)).toEqual({ eth: [], arb: [], op: [OP_USDT0], bsc: [] });
    const [url, init] = fetchImpl.mock.calls[1] as unknown as [string, RequestInit];
    expect(url).toBe("/api/aa/rpc?network=op");
    expect(JSON.parse(init.body as string)).toMatchObject({ method: "ruma_getSponsoredTokens" });
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer tok");
  });

  it("treats an error, a refusal or junk as nothing sponsored", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("network=arb")) throw new Error("offline");
      return answer({ jsonrpc: "2.0", id: 1, result: { tokens: ["nope", 3] } });
    });
    expect(await fetchSponsorship(null, failing as typeof fetch)).toEqual({ eth: [], arb: [], op: [], bsc: [] });
    const refused = vi.fn(async () => answer({ error: "Not found" }));
    expect(await fetchSponsorship(null, refused as typeof fetch)).toEqual({ eth: [], arb: [], op: [], bsc: [] });
  });
});

describe("loadSponsorship", () => {
  beforeEach(() => resetSponsorshipCache());
  const ok = () => vi.fn(async () => answer({ jsonrpc: "2.0", id: 1, result: { tokens: [OP_USDT0] } }));

  it("asks once for any number of screens and renders, then serves the cache until the TTL", async () => {
    const fetchImpl = ok();
    const getToken = vi.fn(async () => "tok");
    let now = 1_000;
    const load = () => loadSponsorship(getToken, { fetchImpl: fetchImpl as typeof fetch, now: () => now });
    // The storm: every mount and every new getAccessToken identity asked again.
    const first = await Promise.all(Array.from({ length: 50 }, load));
    for (let i = 0; i < 200; i++) await load();
    expect(fetchImpl).toHaveBeenCalledTimes(3); // arb, op and bsc, once
    expect(new Set(first).size).toBe(1);
    expect(cachedSponsorship(now)).toEqual({ eth: [], arb: [OP_USDT0], op: [OP_USDT0], bsc: [OP_USDT0] });

    now += SPONSORSHIP_TTL_MS;
    await load();
    expect(fetchImpl).toHaveBeenCalledTimes(6);
  });

  it("does not keep an answer that failed, so the next screen asks again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = vi.fn(async () => {
      throw new Error("offline");
    });
    const opts = { fetchImpl: failing as unknown as typeof fetch, now: () => 1_000 };
    expect(await loadSponsorship(async () => null, opts)).toEqual({ eth: [], arb: [], op: [], bsc: [] });
    expect(cachedSponsorship(1_000)).toBeNull();
    await loadSponsorship(async () => null, opts);
    expect(failing).toHaveBeenCalledTimes(6);
  });

  it("asks without a session when the token cannot be read", async () => {
    const fetchImpl = ok();
    await loadSponsorship(async () => Promise.reject(new Error("no session")), { fetchImpl: fetchImpl as typeof fetch });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer ");
  });
});
