import { afterEach, describe, expect, it, vi } from "vitest";
import { formatLinkAmount, linkName, linkNote, linkUnits, publicLink, type LinkRecord } from "./rules";

describe("linkName", () => {
  it("trims and collapses spaces", () => {
    expect(linkName("  Mario   Ruiz ")).toEqual({ ok: true, name: "Mario Ruiz" });
  });

  it("returns the composed form", () => {
    expect(linkName("Jose\u0301")).toEqual({ ok: true, name: "Jos\u00e9" });
  });

  it("asks for a name when blank", () => {
    expect(linkName(" ")).toEqual({ ok: false, reason: "empty" });
  });

  it.each([
    "Ruma",
    "ruma oficial",
    "Rúma",
    "Ruma_Pagos",
    "Soporte",
    "Suporte",
    "SUPPORT",
    "MiSoporte24",
    "Sopórte",
    "mario.com",
    "www.x",
    "https://x",
    "0x4f2a91",
    "a\u202Eb",
    "\u3164",
    "Ru\u3164ma",
    "a\u034Fb",
    "Ruma2",
    "Ruma24",
    "RumaPay",
    "rumapay",
    "RUMAPAGOS",
    "RumaApp",
    "RumaPix",
    "RumaBank",
    "RumaOficial",
    "Rúma_Pay",
    "Ruma Soporte",
    "RumaGo",
    "MiRuma",
    "MiRumaGo",
    "AppRuma",
    "teamruma",
    "Ana RumaPay",
  ])("rejects %j", (bad) => {
    expect(linkName(bad)).toEqual({ ok: false, reason: "not-allowed" });
  });

  it.each(["Rumaldo", "Rumania", "RUMANIA", "Karuma", "KARUMA", "Rumana", "Rumayor", "Ana Karuma", "J.R. Smith", "María José", "Ana ❤️", "Ana ❤︎"])("accepts the real name %j", (name) => {
    expect(linkName(name)).toEqual({ ok: true, name });
  });
});

describe("linkName, edge cases", () => {
  it("drops an emoji cut in half by the length limit", () => {
    expect(linkName(`${"a".repeat(23)}😀`)).toEqual({ ok: true, name: "a".repeat(23) });
    expect(linkName(`${"a".repeat(22)} 😀`)).toEqual({ ok: true, name: "a".repeat(22) });
    expect(linkName(`${"a".repeat(22)}😀`)).toEqual({ ok: true, name: `${"a".repeat(22)}😀` });
  });

  it("treats a name with nothing visible as blank", () => {
    expect(linkName("\uFE0F")).toEqual({ ok: false, reason: "empty" });
  });
});

describe("linkUnits", () => {
  it.each(["1000000", "20050000", "500000000"])("accepts %s", (ok) => {
    expect(linkUnits(ok)).toBe(BigInt(ok));
  });

  it.each(["990000", "500010000", "20000001", "-1", "2e7", "", " 1000000", "0x1E8480", 5, null])("rejects %o", (bad) => {
    expect(linkUnits(bad)).toBeNull();
  });

  describe("with test amounts on", () => {
    afterEach(() => vi.unstubAllEnvs());

    it("takes cents in development", () => {
      vi.stubEnv("NEXT_PUBLIC_REQUEST_LINKS_TEST_AMOUNTS", "true");
      vi.stubEnv("NODE_ENV", "development");
      expect(linkUnits("10000")).toBe(10_000n);
      expect(linkUnits("500000")).toBe(500_000n);
      for (const bad of ["0", "5000", "500010000"]) expect(linkUnits(bad)).toBeNull();
    });

    it("keeps $1 in production", () => {
      vi.stubEnv("NEXT_PUBLIC_REQUEST_LINKS_TEST_AMOUNTS", "true");
      vi.stubEnv("NODE_ENV", "production");
      expect(linkUnits("500000")).toBeNull();
      expect(linkUnits("1000000")).toBe(1_000_000n);
    });
  });
});

describe("formatLinkAmount", () => {
  it("drops the cents of a whole amount", () => {
    expect(formatLinkAmount(20_000_000n, "es")).toBe("US$20");
  });

  it("uses the language's decimal separator", () => {
    expect(formatLinkAmount(20_050_000n, "es")).toBe("US$20,05");
    expect(formatLinkAmount(20_050_000n, "pt")).toBe("US$20,05");
    expect(formatLinkAmount(20_050_000n, "en")).toBe("US$20.05");
    expect(formatLinkAmount(20_500_000n, "en")).toBe("US$20.50");
  });
});

describe("publicLink", () => {
  const record: LinkRecord = {
    id: "Uiz76cR6EAYKjFxn1L2UM4",
    userId: "did:privy:mario",
    address: "0x1111111111111111111111111111111111111111",
    units: 20_000_000n,
    name: "Mario",
    salt: `0x${"22".repeat(32)}`,
    language: "es",
    createdAt: 1_000,
    expiresAt: 5_000,
    status: "open",
    blocked: false,
  };
  const ctx = { now: 2_000, ownerBlocked: false, pending: false };
  const paid: LinkRecord = { ...record, status: "completed", txHash: "0xabc", completedAt: 3_000 };
  const basics = { name: "Mario", units: "20000000" };

  it("gives an open link what is needed to send", () => {
    expect(publicLink(record, { ...ctx, pending: true })).toEqual({
      ...basics,
      status: "open",
      address: record.address,
      salt: record.salt,
      expiresAt: 5_000,
      pending: true,
      serverNow: 2_000,
    });
  });

  it("expires at the exact expiry time, without destination data", () => {
    expect(publicLink(record, { ...ctx, now: 4_999 }).status).toBe("open");
    expect(publicLink(record, { ...ctx, now: 5_000 })).toEqual({
      ...basics,
      status: "expired",
      pending: false,
      serverNow: 5_000,
    });
  });

  it("keeps a cancelled link cancelled, without destination data", () => {
    const cancelled: LinkRecord = { ...record, status: "cancelled" };
    for (const now of [2_000, 9_000]) {
      expect(publicLink(cancelled, { ...ctx, now })).toEqual({
        ...basics,
        status: "cancelled",
        pending: false,
        serverNow: now,
      });
    }
  });

  it("shows completed even past expiry, without destination data or hash", () => {
    expect(publicLink(paid, { ...ctx, now: 9_000 })).toEqual({
      ...basics,
      status: "completed",
      completedAt: 3_000,
      serverNow: 9_000,
    });
  });

  it("hides everything of a blocked link or owner, whatever its status", () => {
    const blocked = { status: "blocked", serverNow: 2_000 };
    for (const each of [record, paid]) {
      expect(publicLink({ ...each, blocked: true }, ctx)).toEqual(blocked);
      expect(publicLink(each, { ...ctx, ownerBlocked: true })).toEqual(blocked);
    }
  });
});

describe("linkNote", () => {
  it("is optional", () => {
    expect(linkNote("")).toEqual({ ok: true });
    expect(linkNote("   ")).toEqual({ ok: true });
  });

  it("tidies spaces and accents, and cuts at 40 letters", () => {
    expect(linkNote("  Cena   del vi\u0065\u0301rnes ")).toEqual({ ok: true, note: "Cena del vi\u00e9rnes" });
    expect(linkNote("a".repeat(41))).toEqual({ ok: true, note: "a".repeat(40) });
    expect(linkNote(`${"a".repeat(39)}😀`)).toEqual({ ok: true, note: "a".repeat(39) });
  });

  it.each(["mira www.x.com", "https://x.co", "ruma.life", "Soporte Ruma", "0x1234abcd", "Ce\u200bna"])("refuses %s", (raw) => {
    expect(linkNote(raw)).toEqual({ ok: false });
  });
});
