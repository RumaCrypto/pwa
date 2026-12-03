import { describe, expect, it } from "vitest";
import { activeConversionFor, getConversion, listConversions, saveConversion, updateConversion, type OwnWalletConversion } from "./conversions";

function memoryStorage() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
}

const make = (overrides: Partial<OwnWalletConversion> = {}): OwnWalletConversion => ({
  depositAddress: "0xaaa",
  network: "arb",
  symbol: "USDT0",
  amountFormatted: "10.0",
  amountOutFormatted: "9.9",
  createdAt: new Date("2026-12-02T10:00:00Z"),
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
    expect(activeConversionFor(storage, "arb", "USDT0")).toBeUndefined();
    saveConversion(storage, make({ depositAddress: "0x3", phase: "processing" }));
    expect(activeConversionFor(storage, "arb", "USDT0")?.depositAddress).toBe("0x3");
    expect(activeConversionFor(storage, "op", "USDT0")).toBeUndefined();
    expect(activeConversionFor(storage, "arb", "USDC")).toBeUndefined();
  });

  it("survives corrupt storage", () => {
    const storage = { getItem: () => "[1,2]", setItem: () => {} };
    expect(listConversions(storage)).toEqual([]);
    expect(listConversions({ getItem: () => "{oops", setItem: () => {} })).toEqual([]);
  });
});
