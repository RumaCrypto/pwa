import { describe, expect, it, vi } from "vitest";
import type { Address, Hex } from "viem";
import { readDripConfig } from "./config";
import { createMemoryLedger } from "./ledger";
import { handleTopUp, type TopUpDeps } from "./top-up-handler";

const ADDRESS = "0x65a1501669943F82A8FFf66AE419CBfF03934ba5" as Address;
const HASH = "0xabc" as Hex;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function deps(overrides: Partial<TopUpDeps> = {}): TopUpDeps {
  return {
    config: readDripConfig({}),
    ledger: createMemoryLedger(Date.now, { timeoutMs: 1000, pollMs: 5 }),
    ownsWallet: vi.fn(async () => true),
    getBalance: vi.fn(async () => 0n),
    getMaxFeePerGas: vi.fn(async () => 7_000_000n),
    getEthUsdPrice: vi.fn(async () => 200000000000n), // US$2,000
    funderBalance: vi.fn(async () => 10n ** 18n),
    broadcast: vi.fn(async () => HASH),
    confirm: vi.fn(async () => "success" as const),
    ...overrides,
  };
}

describe("handleTopUp", () => {
  it("rejects a body without a valid address", async () => {
    const d = deps();
    expect(await handleTopUp({ address: "nope" }, "u1", d)).toEqual({ status: 400, body: { error: "Invalid address" } });
    expect(d.broadcast).not.toHaveBeenCalled();
  });

  it("refuses to top up a wallet the caller does not own", async () => {
    const d = deps({ ownsWallet: vi.fn(async () => false) });
    expect(await handleTopUp({ address: ADDRESS }, "u1", d)).toEqual({ status: 403, body: { error: "Not your wallet" } });
    expect(d.broadcast).not.toHaveBeenCalled();
  });

  it("does nothing when the wallet can already pay", async () => {
    const d = deps({ getBalance: vi.fn(async () => 35000000000000n) });
    expect(await handleTopUp({ address: ADDRESS }, "u1", d)).toEqual({ status: 200, body: { status: "not_needed" } });
    expect(d.broadcast).not.toHaveBeenCalled();
  });

  it("sends US$0.10 of ETH to an empty wallet and records it", async () => {
    const d = deps();
    expect(await handleTopUp({ address: ADDRESS }, "u1", d)).toEqual({
      status: 200,
      body: { status: "sent", hash: HASH, amountWei: "50000000000000" },
    });
    expect(d.broadcast).toHaveBeenCalledTimes(1);
    expect(d.broadcast).toHaveBeenCalledWith(ADDRESS, 50000000000000n);
    expect(await d.ledger.userSendsToday("u1")).toBe(1);
  });

  it("sends once when two requests race, and the second sees the topped-up balance", async () => {
    let balance = 0n;
    const d = deps({
      getBalance: vi.fn(async () => balance),
      broadcast: vi.fn(async (_to: Address, amount: bigint) => {
        await sleep(20);
        balance += amount;
        return HASH;
      }),
    });
    const results = await Promise.all([handleTopUp({ address: ADDRESS }, "u1", d), handleTopUp({ address: ADDRESS }, "u1", d)]);
    expect(results.map((r) => (r.body as { status?: string }).status).sort()).toEqual(["not_needed", "sent"]);
    expect(d.broadcast).toHaveBeenCalledTimes(1);
  });

  it("answers 409 when the lock cannot be taken in time", async () => {
    const d = deps({ ledger: { ...createMemoryLedger(), withLock: async () => "busy" as const } });
    expect(await handleTopUp({ address: ADDRESS }, "u1", d)).toEqual({ status: 409, body: { error: "A top-up is already in progress" } });
  });

  it("stops at the daily cap", async () => {
    const d = deps();
    for (let i = 0; i < 3; i++) await d.ledger.record("u1", 1n);
    expect(await handleTopUp({ address: ADDRESS }, "u1", d)).toEqual({ status: 429, body: { error: "Gas top-up limit reached" } });
    expect(d.broadcast).not.toHaveBeenCalled();
  });

  it("does not send when the funding wallet cannot cover the top-up", async () => {
    const d = deps({ funderBalance: vi.fn(async () => 0n) });
    expect(await handleTopUp({ address: ADDRESS }, "u1", d)).toEqual({ status: 503, body: { error: "Gas top-ups are unavailable" } });
    expect(d.broadcast).not.toHaveBeenCalled();
    expect(await d.ledger.userSendsToday("u1")).toBe(0);
  });

  it("does not send without a fresh ETH price", async () => {
    const d = deps({ getEthUsdPrice: vi.fn(async () => Promise.reject(new Error("stale"))) });
    expect(await handleTopUp({ address: ADDRESS }, "u1", d)).toEqual({ status: 503, body: { error: "Gas top-ups are unavailable" } });
    expect(d.broadcast).not.toHaveBeenCalled();
  });

  it("reports a failed broadcast without recording it", async () => {
    const d = deps({ broadcast: vi.fn(async () => Promise.reject(new Error("rejected"))) });
    expect(await handleTopUp({ address: ADDRESS }, "u1", d)).toEqual({ status: 503, body: { error: "Gas top-up failed" } });
    expect(await d.ledger.userSendsToday("u1")).toBe(0);
  });

  it("counts a top-up as soon as it is broadcast, even when its receipt times out", async () => {
    const d = deps({ confirm: vi.fn(async () => "timeout" as const) });
    expect(await handleTopUp({ address: ADDRESS }, "u1", d)).toEqual({
      status: 200,
      body: { status: "sent", hash: HASH, amountWei: "50000000000000" },
    });
    expect(await d.ledger.userSendsToday("u1")).toBe(1);
  });

  it("reports a reverted top-up, still counted against the caps", async () => {
    const d = deps({ confirm: vi.fn(async () => "reverted" as const) });
    expect(await handleTopUp({ address: ADDRESS }, "u1", d)).toEqual({ status: 503, body: { error: "Gas top-up failed" } });
    expect(await d.ledger.userSendsToday("u1")).toBe(1);
  });

  it("still answers sent when recording fails after the broadcast", async () => {
    const ledger = createMemoryLedger(Date.now, { timeoutMs: 1000, pollMs: 5 });
    const d = deps({ ledger: { ...ledger, record: async () => Promise.reject(new Error("redis down")) } });
    expect((await handleTopUp({ address: ADDRESS }, "u1", d)).body).toMatchObject({ status: "sent", hash: HASH });
  });

  it("answers 503 instead of crashing when the funding wallet's balance cannot be read", async () => {
    const d = deps({ funderBalance: vi.fn(async () => Promise.reject(new Error("privy down"))) });
    expect(await handleTopUp({ address: ADDRESS }, "u1", d)).toEqual({ status: 503, body: { error: "Gas top-ups are unavailable" } });
    expect(d.broadcast).not.toHaveBeenCalled();
  });
});
