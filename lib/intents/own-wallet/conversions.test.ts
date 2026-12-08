import { describe, expect, it } from "vitest";
import { activeConversionFor, applyStatus, getConversion, isLapsedSigning, needsRefresh, isLeftover, leftoverAfter, listConversions, recordLeftover, saveConversion, updateConversion, type OwnWalletConversion } from "./conversions";
import { OWN_WALLET_TOKENS } from "./config";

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

describe("sent conversions", () => {
  it("keeps sentAt through save and read", () => {
    const storage = memoryStorage();
    const sentAt = new Date("2026-12-02T10:01:00Z");
    saveConversion(storage, make({ sentAt }));
    expect(getConversion(storage, "0xaaa")?.sentAt).toEqual(sentAt);
  });

  it("refreshes a sent conversion that has no tx hash yet", () => {
    expect(needsRefresh(make({ sentAt: new Date("2026-12-02T10:01:00Z") }))).toBe(true);
    expect(needsRefresh(make({ transferTxHash: "0x1" }))).toBe(true);
    expect(needsRefresh(make())).toBe(false);
    expect(needsRefresh(make({ phase: "completed", sentAt: new Date() }))).toBe(false);
  });
});

describe("applyStatus", () => {
  it("reads the record after the fetch, so a phase written meanwhile is not undone", () => {
    const storage = memoryStorage();
    saveConversion(storage, make({ sentAt: new Date("2026-12-02T10:01:00Z") }));
    // Written by the conversion still running in the tab while the status fetch was out.
    updateConversion(storage, "0xaaa", { phase: "transfer_failed", transferTxHash: "0x1" });
    expect(applyStatus(storage, "0xaaa", { status: "PENDING_DEPOSIT" })).toBe("transfer_failed");
    expect(getConversion(storage, "0xaaa")?.phase).toBe("transfer_failed");

    updateConversion(storage, "0xaaa", { phase: "awaiting_deposit" });
    expect(applyStatus(storage, "0xaaa", { status: "PENDING_DEPOSIT" })).toBe("awaiting_deposit");
  });

  it("moves an open conversion on as Aurora reports", () => {
    const storage = memoryStorage();
    saveConversion(storage, make({ phase: "awaiting_deposit" }));
    expect(applyStatus(storage, "0xaaa", { status: "SUCCESS", receivedFormatted: "4.9" }, new Date("2026-12-02T10:05:00Z"))).toBe("completed");
    expect(getConversion(storage, "0xaaa")).toMatchObject({ phase: "completed", receivedFormatted: "4.9", completedAt: new Date("2026-12-02T10:05:00Z") });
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

describe("leftovers", () => {
  const OWNER = "0x1111111111111111111111111111111111111111";
  const eth = { network: "eth" as const, token: OWN_WALLET_TOKENS.eth[2] };

  it("hides a balance up to what our own send left, and shows a new deposit above it", () => {
    const storage = memoryStorage();
    expect(isLeftover(storage, OWNER, { ...eth, amount: 1n })).toBe(false);
    recordLeftover(storage, OWNER, "eth", "ETH", 2_000_000_000_000_000n);
    expect(isLeftover(storage, OWNER, { ...eth, amount: 2_000_000_000_000_000n })).toBe(true);
    expect(isLeftover(storage, OWNER, { ...eth, amount: 1_500_000_000_000_000n })).toBe(true);
    expect(isLeftover(storage, OWNER, { ...eth, amount: 2_000_000_000_000_001n })).toBe(false);
  });

  it("is per wallet, network and token", () => {
    const storage = memoryStorage();
    recordLeftover(storage, OWNER, "eth", "ETH", 10n);
    expect(isLeftover(storage, "0x2222222222222222222222222222222222222222", { ...eth, amount: 5n })).toBe(false);
    expect(isLeftover(storage, OWNER, { network: "arb", token: OWN_WALLET_TOKENS.arb[2], amount: 5n })).toBe(false);
    expect(isLeftover(storage, OWNER, { network: "eth", token: OWN_WALLET_TOKENS.eth[0], amount: 5n })).toBe(false);
  });

  it("caps the read after the send by what was there less what left", () => {
    expect(leftoverAfter(30n, 100n, 60n)).toBe(30n);
    expect(leftoverAfter(100n, 100n, 60n)).toBe(40n);
    expect(leftoverAfter(5n, 100n, 100n)).toBe(0n);
    expect(leftoverAfter(5n, 10n, 20n)).toBe(0n);
  });

  it("ignores a corrupt record", () => {
    const storage = memoryStorage();
    storage.setItem("ruma-own-wallet-leftovers", "not json");
    expect(isLeftover(storage, OWNER, { ...eth, amount: 1n })).toBe(false);
  });
});
