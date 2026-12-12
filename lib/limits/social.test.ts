import { describe, expect, it, vi } from "vitest";

import { createReclaimSession, type ReclaimSessionDeps } from "./reclaim-session";
import {
  PENDING_TTL_MS,
  SOCIAL_LIMIT_USD,
  SOCIAL_PLATFORMS,
  markSocialVerified,
  readPendingSocial,
  readVerifiedSocials,
  savePendingSocial,
} from "./social";

const WALLET = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const OTHER = "0x2222222222222222222222222222222222222222";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

describe("social platforms", () => {
  it("has a limit raise for every platform", () => {
    for (const platform of SOCIAL_PLATFORMS) expect(SOCIAL_LIMIT_USD[platform]).toBeGreaterThan(0);
  });
});

describe("verified socials", () => {
  it("remembers each platform per wallet, whatever the address casing", () => {
    const storage = memoryStorage();
    markSocialVerified(WALLET, "x", storage);
    markSocialVerified(`0x${"A".repeat(40)}`, "linkedin", storage);
    markSocialVerified(WALLET, "x", storage);

    expect([...readVerifiedSocials(WALLET, storage)].sort()).toEqual(["linkedin", "x"]);
    expect(readVerifiedSocials(OTHER, storage).size).toBe(0);
  });

  it("ignores corrupt storage", () => {
    const storage = memoryStorage();
    storage.setItem("ruma-social-verified", "{not json");
    expect(readVerifiedSocials(WALLET, storage).size).toBe(0);
  });
});

describe("pending social session", () => {
  const pending = { address: WALLET, platform: "instagram" as const, request: "{}", startedAt: 1_000 };

  it("is picked back up by the same wallet while fresh", () => {
    const storage = memoryStorage();
    savePendingSocial(pending, storage);
    expect(readPendingSocial(WALLET, { storage, now: 2_000 })).toEqual(pending);
  });

  it("is ignored for another wallet or once Reclaim has given up on it", () => {
    const storage = memoryStorage();
    savePendingSocial(pending, storage);
    expect(readPendingSocial(OTHER, { storage, now: 2_000 })).toBeNull();
    expect(readPendingSocial(WALLET, { storage, now: 1_000 + PENDING_TTL_MS + 1 })).toBeNull();
  });
});

describe("createReclaimSession", () => {
  const deps = (overrides: Partial<ReclaimSessionDeps> = {}): ReclaimSessionDeps => ({
    mint: vi.fn(async () => '{"signature":"0xsig"}'),
    ownsWallet: vi.fn(async () => true),
    ...overrides,
  });

  it("mints a request bound to the caller's wallet", async () => {
    const d = deps();
    const result = await createReclaimSession({ platform: "x", address: WALLET, locale: "es" }, "user-1", d);

    expect(result).toEqual({ status: 200, body: { config: '{"signature":"0xsig"}' } });
    expect(d.ownsWallet).toHaveBeenCalledWith("user-1", WALLET);
    expect(d.mint).toHaveBeenCalledWith({
      platform: "x",
      address: WALLET,
      message: "Social verification for x",
      locale: "es",
    });
  });

  it("rejects an unknown platform or a bad address before minting", async () => {
    const d = deps();
    expect((await createReclaimSession({ platform: "tiktok", address: WALLET }, "user-1", d)).status).toBe(400);
    expect((await createReclaimSession({ platform: "x", address: "0x12" }, "user-1", d)).status).toBe(400);
    expect((await createReclaimSession(null, "user-1", d)).status).toBe(400);
    expect(d.mint).not.toHaveBeenCalled();
  });

  it("refuses a wallet the caller does not own", async () => {
    const d = deps({ ownsWallet: vi.fn(async () => false) });
    expect((await createReclaimSession({ platform: "x", address: OTHER }, "user-1", d)).status).toBe(403);
    expect(d.mint).not.toHaveBeenCalled();
  });

  it("drops a locale Reclaim is not given copy for", async () => {
    const d = deps();
    await createReclaimSession({ platform: "github", address: WALLET, locale: "fr" }, null, d);
    expect(d.mint).toHaveBeenCalledWith(expect.objectContaining({ locale: undefined }));
  });

  it("reports a failed mint without leaking why", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const d = deps({ mint: vi.fn(async () => Promise.reject(new Error("bad secret 0xabc"))) });
    expect(await createReclaimSession({ platform: "x", address: WALLET }, "user-1", d)).toEqual({
      status: 502,
      body: { error: "Could not start the verification" },
    });
  });
});
