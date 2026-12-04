import { describe, expect, it, vi } from "vitest";
import { fetchSponsorship } from "./sponsorship";

const OP_USDT0 = "0x01bFF41798a0BcF287b996046Ca68b395DbC1071";

const answer = (body: unknown) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });

describe("fetchSponsorship", () => {
  it("asks /api/aa/rpc on each network with the session", async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) =>
      answer({ jsonrpc: "2.0", id: 1, result: { tokens: String(url).includes("network=op") ? [OP_USDT0] : [] } }),
    );
    expect(await fetchSponsorship("tok", fetchImpl as typeof fetch)).toEqual({ eth: [], arb: [], op: [OP_USDT0] });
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
    expect(await fetchSponsorship(null, failing as typeof fetch)).toEqual({ eth: [], arb: [], op: [] });
    const refused = vi.fn(async () => answer({ error: "Not found" }));
    expect(await fetchSponsorship(null, refused as typeof fetch)).toEqual({ eth: [], arb: [], op: [] });
  });
});
