import { describe, expect, it } from "vitest";
import { activeConversionFor, getConversion, isLapsedSigning, listConversions, saveConversion, updateConversion, type OwnWalletConversion } from "./conversions";

function memoryStorage() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
}

const T = new Date("2026-12-02T10:10:00Z");
const make = (overrides: Partial<OwnWalletConversion> = {}): OwnWalletConversion => ({
  depositAddress: "0xaaa",
  network: "arb",
  symbol: "USDT0",
  amountFormatted: "10.0",
  amountOutFormatted: "9.9",
  createdAt: new Date("2026-12-02T10:00:00Z"),
  deadline: new Date("2026-12-02T10:30:00Z"),
  phase: "signing",
  ...overrides,
});

describe("own-wallet conversions", () => {
  it("saves, reads and updates while preserving dates", () => {
    const storage = memoryStorage();
    saveConversion(storage, make());
    expect(getConversion(storage, "0xaaa")?.createdAt).toEqual(new Date("2026-12-02T10:00:00Z"));
    const completedAt = new Date("2026-12-02T11:00:00Z");
    const updated = updateConversion(storage, "0xaaa", { phase: "completed", completedAt });
    expect(updated?.phase).toBe("completed");
    expect(getConversion(storage, "0xaaa")).toMatchObject({ phase: "completed", completedAt, createdAt: new Date("2026-12-02T10:00:00Z") });
    expect(updateConversion(storage, "0xnope", { phase: "failed" })).toBeUndefined();
  });

  it("lists the most recent first", () => {
    const storage = memoryStorage();
    saveConversion(storage, make({ depositAddress: "0x1", createdAt: new Date("2026-12-01T00:00:00Z") }));
    saveConversion(storage, make({ depositAddress: "0x2", createdAt: new Date("2026-12-03T00:00:00Z") }));
    saveConversion(storage, make({ depositAddress: "0x3", createdAt: new Date("2026-12-02T00:00:00Z") }));
    expect(listConversions(storage).map((c) => c.depositAddress)).toEqual(["0x2", "0x3", "0x1"]);
  });

  it("finds the in-progress conversion of a token on a network, ignoring terminal ones", () => {
    const storage = memoryStorage();
    saveConversion(storage, make({ depositAddress: "0x1", phase: "completed" }));
    saveConversion(storage, make({ depositAddress: "0x2", phase: "transfer_failed" }));
    expect(activeConversionFor(storage, "arb", "USDT0", T)).toBeUndefined();
    saveConversion(storage, make({ depositAddress: "0x3", phase: "processing" }));
    expect(activeConversionFor(storage, "arb", "USDT0", T)?.depositAddress).toBe("0x3");
    expect(activeConversionFor(storage, "op", "USDT0", T)).toBeUndefined();
    expect(activeConversionFor(storage, "arb", "USDC", T)).toBeUndefined();
  });

  it("frees a token whose signing never produced a hash once the deadline passes", () => {
    const storage = memoryStorage();
    saveConversion(storage, make({ phase: "signing" }));
    expect(activeConversionFor(storage, "arb", "USDT0", T)).toBeDefined();
    expect(activeConversionFor(storage, "arb", "USDT0", new Date("2026-12-02T10:31:00Z"))).toBeUndefined();
  });

  it("keeps a conversion with a tx hash active past the deadline", () => {
    const storage = memoryStorage();
    saveConversion(storage, make({ phase: "awaiting_deposit", transferTxHash: "0xabc" }));
    expect(activeConversionFor(storage, "arb", "USDT0", new Date("2026-12-02T11:00:00Z"))).toBeDefined();
  });

  it("survives corrupt storage", () => {
    const storage = { getItem: () => "[1,2]", setItem: () => {} };
    expect(listConversions(storage)).toEqual([]);
    expect(listConversions({ getItem: () => "{oops", setItem: () => {} })).toEqual([]);
  });
});

describe("isLapsedSigning", () => {
  const deadline = new Date("2026-12-02T12:30:00Z");
  const after = new Date("2026-12-02T12:31:00Z");
  it("is true only for a hashless signing record past its deadline", () => {
    expect(isLapsedSigning({ phase: "signing", deadline }, after)).toBe(true);
    expect(isLapsedSigning({ phase: "signing", deadline }, new Date("2026-12-02T12:00:00Z"))).toBe(false);
    expect(isLapsedSigning({ phase: "signing", deadline, transferTxHash: "0xabc" }, after)).toBe(false);
    expect(isLapsedSigning({ phase: "awaiting_deposit", deadline }, after)).toBe(false);
  });
});
