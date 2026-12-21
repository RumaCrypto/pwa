import { describe, expect, it } from "vitest";
import { initialsFrom, truncateAddress, addressLines } from "./format";

describe("initialsFrom", () => {
  it("gives one letter for a single-word name", () => {
    expect(initialsFrom("Rosa")).toBe("R");
    expect(initialsFrom("Diego")).toBe("D");
  });

  it("keeps accented letters", () => {
    expect(initialsFrom("Mamá")).toBe("M");
    expect(initialsFrom("Ángela")).toBe("Á");
  });

  it("skips punctuation so an abbreviated name still reads right", () => {
    expect(initialsFrom("J. Carlos")).toBe("JC");
  });

  it("uses at most two letters", () => {
    expect(initialsFrom("Juan Carlos Vera")).toBe("JC");
  });

  it("falls back when there is nothing to take", () => {
    expect(initialsFrom("")).toBe("?");
    expect(initialsFrom("   ")).toBe("?");
    expect(initialsFrom("!!!")).toBe("?");
  });
});

describe("truncateAddress", () => {
  it("keeps the ends and elides the middle", () => {
    expect(truncateAddress("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913")).toBe("0x8335…2913");
  });
});

describe("addressLines", () => {
  it("splits an EVM address in two equal lines", () => {
    expect(addressLines("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913")).toEqual(["0x833589fCD6eDb6E08f4", "c7C32D4f71b54bdA02913"]);
  });

  it("splits a Tron address evenly and keeps a short name on one line", () => {
    expect(addressLines("TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t").map((l) => l.length)).toEqual([17, 17]);
    expect(addressLines("alice.near")).toEqual(["alice.near"]);
  });

  it.each(["bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq", "a".repeat(64), "a.near", ""])("loses nothing of %s and never passes 22 per line", (address) => {
    const lines = addressLines(address);
    expect(lines.join("")).toBe(address);
    expect(lines.every((line) => line.length <= 22)).toBe(true);
  });
});
