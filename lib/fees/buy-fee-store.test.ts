import { describe, expect, it } from "vitest";
import type { Hex } from "viem";
import { createMemoryBuyFeeRedis, createRedisBuyFeeStore, getBuyFeeStore, type BuyFeeRecord } from "./buy-fee-store";

const record = (orderId: string, value = 500_000n): BuyFeeRecord => ({
  orderId,
  userId: "u1",
  status: "pending",
  auth: {
    from: "0xb84639552171E6F30c7a1f0F0E337dE57B31422C",
    to: "0x7777777777777777777777777777777777777777",
    value,
    validAfter: 0n,
    validBefore: 1_800_086_400n,
    nonce: `0x${"ab".repeat(32)}`,
    signature: `0x${"cd".repeat(65)}`,
  },
});

describe("buy fee store", () => {
  it("keeps one record per order: a second add changes nothing", async () => {
    const store = createRedisBuyFeeStore(createMemoryBuyFeeRedis());
    expect(await store.add(record("42"))).toBe(true);
    expect(await store.add(record("42", 999n))).toBe(false);
    expect((await store.get("42"))?.auth.value).toBe(500_000n);
  });

  it("round-trips the authorization's bigints", async () => {
    const store = createRedisBuyFeeStore(createMemoryBuyFeeRedis());
    await store.add(record("42"));
    expect(await store.get("42")).toEqual(record("42"));
  });

  it("lists pending records until they are collected or dropped", async () => {
    const store = createRedisBuyFeeStore(createMemoryBuyFeeRedis());
    await store.add(record("1"));
    await store.add(record("2"));
    await store.add(record("3"));
    await store.setStatus("1", "collected", "0xabc" as Hex);
    await store.setStatus("2", "dropped");
    expect((await store.pending()).map((r) => r.orderId)).toEqual(["3"]);
    expect(await store.get("1")).toMatchObject({ status: "collected", txHash: "0xabc" });
  });

  it("reads records Upstash hands back already parsed", async () => {
    const redis = createMemoryBuyFeeRedis();
    const parsing = { ...redis, get: async (key: string) => JSON.parse(((await redis.get(key)) as string | null) ?? "null") };
    const store = createRedisBuyFeeStore(parsing);
    await store.add(record("42"));
    expect(await store.get("42")).toEqual(record("42"));
  });

  it("lets one collector at a time hold an order's lock", async () => {
    const store = createRedisBuyFeeStore(createMemoryBuyFeeRedis());
    expect(await store.lock("42", 60_000)).toBe(true);
    expect(await store.lock("42", 60_000)).toBe(false);
    await store.unlock("42");
    expect(await store.lock("42", 60_000)).toBe(true);
  });

  it("is null in production without Redis, never per-instance memory", async () => {
    expect(await getBuyFeeStore({ VERCEL_ENV: "production" })).toBeNull();
    expect(await getBuyFeeStore({})).not.toBeNull();
  });
});
