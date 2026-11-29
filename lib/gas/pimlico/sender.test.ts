import { describe, expect, it } from "vitest";
import { RpcRequestError } from "viem";
import { SIMPLE_7702_IMPLEMENTATION, SponsoredOutcomeUnknown, needsDelegation, rejectedByBundler, waitForSponsoredReceipt } from "./sender";

describe("needsDelegation", () => {
  it("asks for a 7702 authorization when the wallet has no code", () => {
    expect(needsDelegation(undefined)).toBe(true);
    expect(needsDelegation("0x")).toBe(true);
  });

  it("re-delegates a wallet pointing at another implementation, such as Privy's Kernel", () => {
    expect(needsDelegation("0xef0100d6cedde84be40893d153be9d467cd6ad37875b28")).toBe(true);
  });

  it("does not ask again once the wallet points at the Simple7702 account", () => {
    expect(needsDelegation(`0xef0100${SIMPLE_7702_IMPLEMENTATION.slice(2).toLowerCase()}`)).toBe(false);
  });
});

describe("rejectedByBundler", () => {
  const rpc = (code: number) =>
    new Error("send failed", { cause: new RpcRequestError({ body: {}, error: { code, message: "x" }, url: "x" }) });

  it("is true for codes that mean the operation was refused before it went out", () => {
    expect(rejectedByBundler(rpc(-32500))).toBe(true); // ERC-7769 validation
    expect(rejectedByBundler(rpc(-32001))).toBe(true); // Ruma's proxy refused it
    expect(rejectedByBundler(rpc(-32602))).toBe(true);
  });

  it("is false for codes that say nothing about whether it went out", () => {
    expect(rejectedByBundler(rpc(-32603))).toBe(false);
    expect(rejectedByBundler(rpc(-32098))).toBe(false); // proxy: outcome unknown
  });

  it("is false for a network failure, where the operation may have gone out", () => {
    expect(rejectedByBundler(new Error("fetch failed", { cause: new TypeError("network error") }))).toBe(false);
  });
});

describe("waitForSponsoredReceipt", () => {
  const HASH = "0xop" as const;
  const clock = () => {
    let t = 0;
    return { now: () => t, sleep: async (ms: number) => void (t += ms) };
  };

  it("keeps polling through transient errors until the receipt arrives", async () => {
    let calls = 0;
    const getReceipt = async () => {
      calls += 1;
      if (calls === 1) throw new Error("429 Too Many Requests");
      if (calls === 2) return null;
      return { success: true, receipt: { transactionHash: "0xtx" as const } };
    };
    expect(await waitForSponsoredReceipt(getReceipt, HASH, { timeoutMs: 60_000, intervalMs: 2_000, ...clock() })).toBe("0xtx");
    expect(calls).toBe(3);
  });

  it("says the operation may still go through, with its hash, when time runs out", async () => {
    const error = await waitForSponsoredReceipt(async () => null, HASH, { timeoutMs: 10_000, intervalMs: 2_000, ...clock() }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SponsoredOutcomeUnknown);
    expect((error as Error).message).toContain(HASH);
  });

  it("reports a reverted operation as a failure", async () => {
    const getReceipt = async () => ({ success: false, receipt: { transactionHash: "0xtx" as const } });
    await expect(waitForSponsoredReceipt(getReceipt, HASH, { timeoutMs: 10_000, intervalMs: 2_000, ...clock() })).rejects.toThrow(/reverted/);
  });
});
