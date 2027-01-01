import { describe, expect, it } from "vitest";
import type { Address } from "viem";
import { clearPendingSend, readPendingSend, savePendingSend, type PendingSend } from "./pending-send";

const ANA = "0xA1a1a1A1A1A1A1A1A1a1a1a1a1A1A1a1A1a1a1a1" as Address;
const BEA = "0x2222222222222222222222222222222222222222" as Address;
const ID = "3yZe7dXkq9mPzRtVwB2nHs";
const KEY = `ruma:link-send:${ANA.toLowerCase()}:${ID}`;
const send: PendingSend = { id: ID, wallet: ANA, address: BEA, units: "20050000", name: "José", fromBlock: "1000", validBefore: 2_600 };

function memory() {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
  return { data, storage };
}

describe("pending send", () => {
  it("survives a reload, under the wallet and the link", () => {
    const { data, storage } = memory();
    savePendingSend(storage, ANA, ID, send);
    expect([...data.keys()]).toEqual([KEY]);
    expect(readPendingSend(storage, ANA.toLowerCase() as Address, ID)).toEqual(send);
  });

  it("is not seen by another account or another link", () => {
    const { storage } = memory();
    savePendingSend(storage, ANA, ID, send);
    expect(readPendingSend(storage, BEA, ID)).toBeNull();
    expect(readPendingSend(storage, ANA, "Uiz76cR6EAYKjFxn1L2UM4")).toBeNull();
  });

  it("is gone once cleared", () => {
    const { data, storage } = memory();
    savePendingSend(storage, ANA, ID, send);
    clearPendingSend(storage, ANA, ID);
    expect(data.size).toBe(0);
  });

  it.each([
    ["broken JSON", "{"],
    ["not an object", "null"],
    ["an unreadable amount", JSON.stringify({ ...send, units: "x" })],
    ["an unreadable block", JSON.stringify({ ...send, fromBlock: 5 })],
    ["no expiry", JSON.stringify({ ...send, validBefore: undefined })],
    ["another link", JSON.stringify({ ...send, id: "Uiz76cR6EAYKjFxn1L2UM4" })],
    ["another wallet", JSON.stringify({ ...send, wallet: BEA })],
    ["no name", JSON.stringify({ ...send, name: undefined })],
    ["no address", JSON.stringify({ ...send, address: "0x1" })],
  ])("ignores %s", (_, raw) => {
    const { data, storage } = memory();
    data.set(KEY, raw);
    expect(readPendingSend(storage, ANA, ID)).toBeNull();
  });

  it("keeps a good hash and cost, and drops bad ones without losing the send", () => {
    const { storage } = memory();
    const good = { ...send, txHash: `0x${"ab".repeat(32)}` as const, networkCost: "paid:1200" };
    savePendingSend(storage, ANA, ID, good);
    expect(readPendingSend(storage, ANA, ID)).toEqual(good);
    savePendingSend(storage, ANA, ID, { ...send, txHash: "0x12", networkCost: 5 } as never);
    expect(readPendingSend(storage, ANA, ID)).toEqual(send);
    savePendingSend(storage, ANA, ID, { ...send, networkCost: "a lot" });
    expect(readPendingSend(storage, ANA, ID)).toEqual(send);
  });

  it("says when storage is blocked", () => {
    const blocked = { ...memory().storage, getItem: () => { throw new Error("blocked"); } };
    expect(() => readPendingSend(blocked, ANA, ID)).toThrow("blocked");
  });
});
