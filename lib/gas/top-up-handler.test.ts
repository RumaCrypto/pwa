import { describe, expect, it, vi } from "vitest";
import type { Address, Hex } from "viem";
import { readDripConfig } from "./config";
import { buildAuthorization } from "./charge";
import { createMemoryLedger } from "./ledger";
import { handleTopUp, type TopUpDeps } from "./top-up-handler";

const ADDRESS = "0x65a1501669943F82A8FFf66AE419CBfF03934ba5" as Address;
const HASH = "0xabc" as Hex;
const PAY_HASH = "0xpay" as Hex;
const TREASURY = "0x1111111111111111111111111111111111111111" as Address;
const NOW = 1_800_000_000;
const SIGNATURE = "0x5167" as Hex;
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
    charge: { priceUsdc: 100000n, treasury: TREASURY },
    checkAuthorization: vi.fn(async () => "ok" as const),
    collect: vi.fn(async () => PAY_HASH),
    authorizationUsed: vi.fn(async () => false),
    nowSeconds: () => NOW,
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
      body: { status: "sent", hash: HASH, amountWei: "50000000000000", charge: { kind: "free" } },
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
      body: { status: "sent", hash: HASH, amountWei: "50000000000000", charge: { kind: "free" } },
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

  describe("after the free top-up", () => {
    async function paidDeps(overrides: Partial<TopUpDeps> = {}) {
      const d = deps(overrides);
      await d.ledger.markFreeTopUpUsed("u1");
      return d;
    }
    const authorization = () => {
      const auth = buildAuthorization({ to: TREASURY, value: "100000", validForSeconds: 600 }, ADDRESS, NOW, `0x${"ab".repeat(32)}`);
      return {
        address: ADDRESS,
        signature: SIGNATURE,
        authorization: { ...auth, value: auth.value.toString(), validAfter: auth.validAfter.toString(), validBefore: auth.validBefore.toString() },
      };
    };

    it("marks the first top-up as the free one", async () => {
      const d = deps();
      expect((await handleTopUp({ address: ADDRESS }, "u1", d)).body).toMatchObject({ status: "sent", charge: { kind: "free" } });
      expect(await d.ledger.freeTopUpUsed("u1")).toBe(true);
    });

    it("asks for payment terms instead of sending when no authorization comes with the request", async () => {
      const d = await paidDeps();
      expect(await handleTopUp({ address: ADDRESS }, "u1", d)).toEqual({
        status: 402,
        body: { status: "payment_required", terms: { to: TREASURY, value: "100000", validForSeconds: 600 } },
      });
      expect(d.broadcast).not.toHaveBeenCalled();
    });

    it("collects the charge before sending the ETH", async () => {
      const order: string[] = [];
      const d = await paidDeps({
        collect: vi.fn(async () => (order.push("collect"), PAY_HASH)),
        broadcast: vi.fn(async () => (order.push("broadcast"), HASH)),
      });
      expect((await handleTopUp(authorization(), "u1", d)).body).toMatchObject({ status: "sent", charge: { kind: "paid", usdc: "100000" } });
      expect(order).toEqual(["collect", "broadcast"]);
      expect(d.confirm).toHaveBeenCalledWith(PAY_HASH);
    });

    it("leaves a credit when the charge went through but the ETH did not, and spends it next time", async () => {
      const d = await paidDeps({ broadcast: vi.fn(async () => Promise.reject(new Error("privy down"))) });
      expect(await handleTopUp(authorization(), "u1", d)).toEqual({
        status: 503,
        body: { error: "Your network top-up is paid and will be sent with your next transaction" },
      });
      expect(await d.ledger.credits("u1")).toBe(1);

      d.broadcast = vi.fn(async () => HASH);
      expect((await handleTopUp({ address: ADDRESS }, "u1", d)).body).toMatchObject({ status: "sent", charge: { kind: "credit" } });
      expect(d.collect).toHaveBeenCalledTimes(1);
    });

    it("refuses an authorization for another amount without touching the chain", async () => {
      const d = await paidDeps();
      const body = authorization();
      body.authorization.value = "99999";
      expect(await handleTopUp(body, "u1", d)).toEqual({ status: 400, body: { error: "wrong amount" } });
      expect(d.checkAuthorization).not.toHaveBeenCalled();
      expect(d.collect).not.toHaveBeenCalled();
    });

    it("refuses a wallet without enough USDC before collecting", async () => {
      const d = await paidDeps({ checkAuthorization: vi.fn(async () => "insufficient_usdc" as const) });
      expect(await handleTopUp(authorization(), "u1", d)).toEqual({ status: 400, body: { error: "Not enough USDC to pay the network top-up" } });
      expect(d.collect).not.toHaveBeenCalled();
    });

    it("sends nothing when the charge does not confirm", async () => {
      const d = await paidDeps({ confirm: vi.fn(async () => "reverted" as const) });
      expect(await handleTopUp(authorization(), "u1", d)).toEqual({ status: 503, body: { error: "Gas top-up payment failed" } });
      expect(d.broadcast).not.toHaveBeenCalled();
      expect(await d.ledger.credits("u1")).toBe(0);
    });

    it("cannot charge without a treasury, while the free top-up still works", async () => {
      const free = deps({ charge: { priceUsdc: 100000n, treasury: null } });
      expect((await handleTopUp({ address: ADDRESS }, "u1", free)).status).toBe(200);
      const paid = await paidDeps({ charge: { priceUsdc: 100000n, treasury: null } });
      expect(await handleTopUp(authorization(), "u1", paid)).toEqual({ status: 503, body: { error: "Gas top-ups are not configured" } });
    });

    it("goes on to send the ETH when the charge's receipt is late but USDC shows it was used", async () => {
      const d = await paidDeps({
        confirm: vi.fn(async (hash: Hex) => (hash === PAY_HASH ? ("timeout" as const) : ("success" as const))),
        authorizationUsed: vi.fn(async () => true),
      });
      expect((await handleTopUp(authorization(), "u1", d)).body).toMatchObject({ status: "sent", charge: { kind: "paid", usdc: "100000" } });
      expect(d.broadcast).toHaveBeenCalledTimes(1);
    });

    it("keeps an unconfirmed charge pending, blocks a second charge, and turns it into a credit once it lands", async () => {
      const d = await paidDeps({ collect: vi.fn(async () => Promise.reject(new Error("network error after broadcast"))) });
      expect(await handleTopUp(authorization(), "u1", d)).toEqual({ status: 503, body: { error: "Gas top-up payment failed" } });
      expect(await d.ledger.pendingCharge("u1")).toMatchObject({ from: ADDRESS, validBefore: "1800000600" });

      // Still unconfirmed and not expired: no new charge is asked for.
      expect(await handleTopUp({ address: ADDRESS }, "u1", d)).toEqual({
        status: 409,
        body: { error: "Your last network top-up payment is still being confirmed" },
      });

      // It landed after all: the next top-up is the one it paid for.
      d.authorizationUsed = vi.fn(async () => true);
      expect((await handleTopUp({ address: ADDRESS }, "u1", d)).body).toMatchObject({ status: "sent", charge: { kind: "credit" } });
      expect(await d.ledger.pendingCharge("u1")).toBeNull();
      expect(d.collect).toHaveBeenCalledTimes(1);
    });

    it("drops a pending charge that expired unused and asks for a new one", async () => {
      const d = await paidDeps();
      await d.ledger.setPendingCharge("u1", { from: ADDRESS, nonce: `0x${"ab".repeat(32)}`, validBefore: String(NOW - 1) });
      expect((await handleTopUp({ address: ADDRESS }, "u1", d)).status).toBe(402);
      expect(await d.ledger.pendingCharge("u1")).toBeNull();
    });

    it("does not leave a pending charge when the charge was mined and reverted unused", async () => {
      const d = await paidDeps({ confirm: vi.fn(async () => "reverted" as const) });
      expect((await handleTopUp(authorization(), "u1", d)).status).toBe(503);
      expect(await d.ledger.pendingCharge("u1")).toBeNull();
    });

    it("leaves a credit when a paid top-up's ETH transfer reverts", async () => {
      const d = await paidDeps({ confirm: vi.fn(async (hash: Hex) => (hash === PAY_HASH ? ("success" as const) : ("reverted" as const))) });
      expect(await handleTopUp(authorization(), "u1", d)).toEqual({
        status: 503,
        body: { error: "Your network top-up is paid and will be sent with your next transaction" },
      });
      expect(await d.ledger.credits("u1")).toBe(1);
    });
  });
});
