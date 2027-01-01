import { describe, expect, it } from "vitest";
import { isLinkId, linkIdFor, linkNonce, matchesLinkId, newSalt } from "./fingerprint";

const F = {
  address: "0x1111111111111111111111111111111111111111",
  units: 20_000_000n,
  name: "Mario",
  salt: `0x${"22".repeat(32)}`,
} as const;
const ID = "Uiz76cR6EAYKjFxn1L2UM4";

describe("linkIdFor", () => {
  it("matches the reference fingerprint", () => {
    expect(linkIdFor(F)).toBe(ID);
  });

  it("gives the same id for both ways of typing an accent", () => {
    expect(linkIdFor({ ...F, name: "Jose\u0301" })).toBe(linkIdFor({ ...F, name: "Jos\u00e9" }));
  });
});

describe("a link with a note", () => {
  const noted = { ...F, note: "Cena" };
  const id = linkIdFor(noted);

  it("has its own id, and no note is the same as an empty one", () => {
    expect(id).not.toBe(ID);
    expect(linkIdFor({ ...F, note: "" })).toBe(ID);
  });

  it("no longer matches if the note is changed, removed or added", () => {
    expect(matchesLinkId(id, noted)).toBe(true);
    expect(matchesLinkId(id, { ...F, note: "Renta" })).toBe(false);
    expect(matchesLinkId(id, F)).toBe(false);
    expect(matchesLinkId(ID, noted)).toBe(false);
  });
});

describe("matchesLinkId", () => {
  it("accepts the data the id was made from", () => {
    expect(matchesLinkId(ID, F)).toBe(true);
  });

  it.each([
    { address: "0x3333333333333333333333333333333333333333" },
    { units: 20_010_000n },
    { name: "Maria" },
    { salt: `0x${"44".repeat(32)}` },
  ] as const)("rejects a changed %o", (change) => {
    expect(matchesLinkId(ID, { ...F, ...change })).toBe(false);
  });

  it("says no, without throwing, to data that can't be encoded", () => {
    expect(matchesLinkId(ID, { ...F, address: "0x12" })).toBe(false);
    expect(matchesLinkId(ID, { ...F, salt: `0x${"22".repeat(33)}` })).toBe(false);
  });
});

describe("isLinkId", () => {
  it("accepts a fingerprint", () => {
    expect(isLinkId(ID)).toBe(true);
  });

  it.each(["", "../home", "https://x.co", "0".repeat(22), "a".repeat(23), undefined, 5])("rejects %o", (bad) => {
    expect(isLinkId(bad)).toBe(false);
  });
});

describe("linkNonce", () => {
  it("is derived from the id alone", () => {
    expect(linkNonce(ID)).toBe("0x61b10878ce5bd260cdbd83915a756090b2105a1e17d8ef33e819d13c15fd1f31");
  });
});

describe("newSalt", () => {
  it("returns 32 fresh random bytes", () => {
    expect(newSalt()).toMatch(/^0x[0-9a-f]{64}$/);
    expect(newSalt()).not.toBe(newSalt());
  });
});
