import { describe, expect, it } from "vitest";
import type { Address, Hex } from "viem";
import type { ReceiptData } from "./receipt";
import { MAX_RECEIPTS, readReceipt, saveReceipt } from "./store";

const ANA = "0x2222222222222222222222222222222222222AbC" as Address;
const LUIS = "0x3333333333333333333333333333333333333333" as Address;
const hash = (n: number): Hex => `0x${n.toString(16).padStart(64, "0")}`;
const receipt = (n = 1, over: Partial<ReceiptData> = {}): ReceiptData => ({
  linkId: "WeAf6ZoWeAf6ZoWeAf6Zo1", txHash: hash(n), units: "20050000", from: "Ana", to: "Mario", paidAt: 1_800_000_000, networkCost: "paid:900", ...over,
});

function memory() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

describe("receipts on this device", () => {
  it("finds one by wallet and hash, in any case", () => {
    const storage = memory();
    saveReceipt(storage, ANA, receipt(10));
    expect(readReceipt(storage, ANA.toLowerCase() as Address, hash(10).toUpperCase().replace("0X", "0x"))).toEqual(receipt(10));
    expect(readReceipt(storage, ANA, hash(2))).toBeNull();
    expect(readReceipt(storage, LUIS, hash(10))).toBeNull();
  });

  it("keeps one per hash: the last", () => {
    const storage = memory();
    saveReceipt(storage, ANA, receipt(1, { from: null }));
    saveReceipt(storage, ANA, receipt(1));
    expect(readReceipt(storage, ANA, hash(1))?.from).toBe("Ana");
    expect(JSON.parse([...storage.data.values()][0])).toHaveLength(1);
  });

  it("drops the oldest past the limit", () => {
    const storage = memory();
    for (let n = 0; n <= MAX_RECEIPTS; n++) saveReceipt(storage, ANA, receipt(n));
    expect(readReceipt(storage, ANA, hash(0))).toBeNull();
    expect(readReceipt(storage, ANA, hash(1))).not.toBeNull();
    expect(readReceipt(storage, ANA, hash(MAX_RECEIPTS))).not.toBeNull();
  });

  it("stores and returns only the receipt's own data", () => {
    const storage = memory();
    saveReceipt(storage, ANA, { ...receipt(), address: LUIS } as ReceiptData);
    expect([...storage.data.values()][0]).not.toContain(LUIS);
    const [key] = storage.data.keys();
    storage.data.set(key, JSON.stringify([{ ...receipt(), address: LUIS }]));
    expect(readReceipt(storage, ANA, hash(1))).toEqual(receipt());
  });

  it.each<[string, unknown]>([
    ["not a list", {}],
    ["nothing", [null, 3]],
    ["a bad link", [receipt(1, { linkId: "../x" })]],
    ["a bad amount", [receipt(1, { units: "9000000000" })]],
    ["a bad name", [receipt(1, { to: "https://evil.com" })]],
    ["a sender with an email", [receipt(1, { from: "ana@gmail.com" })]],
    ["no date", [receipt(1, { paidAt: Number.NaN })]],
    ["an impossible date", [receipt(1, { paidAt: 1e15 })]],
  ])("ignores %s", (_, stored) => {
    const storage = memory();
    saveReceipt(storage, ANA, receipt());
    const [key] = storage.data.keys();
    storage.data.set(key, JSON.stringify(stored));
    expect(readReceipt(storage, ANA, hash(1))).toBeNull();
  });

  it("drops a cost it can't read, and keeps the rest", () => {
    const storage = memory();
    saveReceipt(storage, ANA, receipt(1, { networkCost: "lots" }));
    expect(readReceipt(storage, ANA, hash(1))).toEqual(receipt(1, { networkCost: undefined }));
  });

  it("starts over when the list is broken", () => {
    const storage = memory();
    saveReceipt(storage, ANA, receipt());
    const [key] = storage.data.keys();
    storage.data.set(key, "{oops");
    expect(readReceipt(storage, ANA, hash(1))).toBeNull();
    saveReceipt(storage, ANA, receipt(2));
    expect(readReceipt(storage, ANA, hash(2))).toEqual(receipt(2));
  });

  it("never throws when storage is blocked, full or missing", () => {
    const fail = () => {
      throw new Error("QuotaExceededError");
    };
    const blocked = { getItem: fail, setItem: fail, removeItem: fail };
    const full = { ...memory(), setItem: fail };
    for (const storage of [blocked, full, null]) {
      expect(() => saveReceipt(storage, ANA, receipt())).not.toThrow();
      expect(readReceipt(storage, ANA, hash(1))).toBeNull();
    }
  });
});
