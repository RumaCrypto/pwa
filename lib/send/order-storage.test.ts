import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readOrders, writeOrders, type StorableOrder } from "./order-storage";

describe("order storage", () => {
  beforeEach(() => {
    const data = new Map<string, string>();
    globalThis.localStorage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
      clear: () => data.clear(),
      key: () => null,
      length: 0,
    } as Storage;
  });
  afterEach(() => {
    delete (globalThis as { localStorage?: Storage }).localStorage;
  });

  it("keeps an order's network cost", () => {
    const order = {
      id: "1",
      kind: "p2p",
      createdAt: new Date("2026-11-27T12:00:00Z"),
      p2pOrderId: 1n,
      placeTxHash: "0xabc",
      phase: "completed",
      networkCost: "paid:100000",
      quote: {
        send: { amount: 2000000n, currency: "COP" },
        fee: { amount: 0n, currency: "COP" },
        total: { amount: 2000000n, currency: "COP" },
        receive: { amount: 500n, currency: "USD" },
        rate: 4000,
        lockedAt: new Date("2026-11-27T12:00:00Z"),
        expiresAt: new Date("2026-11-27T12:05:00Z"),
      },
    } as unknown as StorableOrder;
    writeOrders("test-orders", [order]);
    expect(readOrders<StorableOrder>("test-orders")[0].networkCost).toBe("paid:100000");
  });
});
