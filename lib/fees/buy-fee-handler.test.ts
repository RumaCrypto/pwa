import { describe, expect, it, vi } from "vitest";
import type { Hex } from "viem";
import { buildBuyFeeAuthorization, serializeSignedAuthorization, transferWithAuthorizationData, type SignedAuthorization } from "./buy-fee-authorization";
import { collectBuyFee, collectBuyFeeFor, expectedBuyFee, registerBuyFee, sweepBuyFees, type BuyFeeDeps, type BuyFeeOrder } from "./buy-fee-handler";
import { createMemoryBuyFeeRedis, createRedisBuyFeeStore } from "./buy-fee-store";
import type { RampFee } from "./ramp-fee";

const USER = "0xb84639552171E6F30c7a1f0F0E337dE57B31422C" as const;
const OTHER = "0x2222222222222222222222222222222222222222" as const;
const T = "0x7777777777777777777777777777777777777777" as const;
const NOW = 1_800_000_000;
const FEE: RampFee = { enabled: true, bps: 50, minCents: 10n, treasury: T };
const NONCE = `0x${"ab".repeat(32)}` as Hex;
const SIG = `0x${"cd".repeat(65)}` as Hex;

const signed = (overrides: Partial<SignedAuthorization> = {}): SignedAuthorization => ({
  ...buildBuyFeeAuthorization({ from: USER, treasury: T, value: 500_000n, nowSeconds: NOW, nonce: NONCE }),
  signature: SIG,
  ...overrides,
});

function setup(order: Partial<BuyFeeOrder> = {}, overrides: Partial<BuyFeeDeps> = {}) {
  const deps: BuyFeeDeps = {
    store: createRedisBuyFeeStore(createMemoryBuyFeeRedis()),
    fee: FEE,
    // 100 USDC: a 0.50 fee.
    getOrder: vi.fn(async () => ({ type: "buy" as const, status: "placed" as const, user: USER, usdcAmount: 100_000_000n, currency: "BRL", ...order })),
    getFeeConfig: vi.fn(async () => null),
    verifySignature: vi.fn(async () => true),
    ownsWallet: vi.fn(async () => true),
    usdcBalance: vi.fn(async () => 100_000_000n),
    authorizationUsed: vi.fn(async () => false),
    submit: vi.fn(async () => ({ hash: "0xfee" as Hex, status: "success" as const })),
    receiptStatus: vi.fn(async () => null),
    nowSeconds: () => NOW,
    ...overrides,
  };
  return deps;
}

const body = (auth = signed(), orderId = "42") => ({ orderId, auth: serializeSignedAuthorization(auth) });

describe("expectedBuyFee", () => {
  it("is the ramp fee on the order's USDC, in USDC units", () => {
    expect(expectedBuyFee(100_000_000n, FEE)).toBe(500_000n);
    expect(expectedBuyFee(10_000_000n, FEE)).toBe(100_000n);
  });

  it("waives the minimum when p2p.me bills its fixed fee on the buy", () => {
    const fees = { smallOrderThreshold: 10_000_000n, smallOrderFixedFeeBuy: 50_000n, smallOrderFixedFeeSell: 0n, smallOrderFixedFeePay: 0n };
    // 5 USDC at 0.5%: 0.025, rounded up to 0.03, no 0.10 minimum.
    expect(expectedBuyFee(5_000_000n, FEE, fees)).toBe(30_000n);
    expect(expectedBuyFee(5_000_000n, FEE, null)).toBe(100_000n);
  });
});

describe("registerBuyFee", () => {
  it("saves a valid authorization for the caller's buy order", async () => {
    const deps = setup();
    expect(await registerBuyFee(body(), "u1", deps)).toEqual({ status: 200, body: { ok: true } });
    expect(await deps.store.get("42")).toMatchObject({ userId: "u1", status: "pending", auth: signed() });
  });

  it("refuses a malformed request or fees that are off", async () => {
    expect((await registerBuyFee({ orderId: "x", auth: {} }, "u1", setup())).status).toBe(400);
    expect(await registerBuyFee(body(), "u1", setup({}, { fee: { ...FEE, enabled: false } }))).toEqual({ status: 400, body: { error: "fees off" } });
  });

  it("refuses a wallet the caller does not own", async () => {
    expect((await registerBuyFee(body(), "u1", setup({}, { ownsWallet: vi.fn(async () => false) }))).status).toBe(403);
  });

  it("refuses an order that is not this wallet's buy, or is cancelled", async () => {
    expect((await registerBuyFee(body(), "u1", setup({ type: "sell" }))).body.error).toBe("not this wallet's buy or pay order");
    expect((await registerBuyFee(body(), "u1", setup({ user: OTHER }))).body.error).toBe("not this wallet's buy or pay order");
    expect((await registerBuyFee(body(), "u1", setup({ status: "cancelled" }))).body.error).toBe("order cancelled");
  });

  it("refuses an authorization that does not match the order's fee", async () => {
    expect((await registerBuyFee(body(signed({ value: 400_000n })), "u1", setup())).body.error).toBe("wrong amount");
    expect((await registerBuyFee(body(signed({ to: OTHER })), "u1", setup())).body.error).toBe("wrong to");
    expect((await registerBuyFee(body(signed({ validBefore: BigInt(NOW + 3600) })), "u1", setup())).body.error).toBe("expires too soon");
  });

  it("refuses a bad signature and saves nothing", async () => {
    const deps = setup({}, { verifySignature: vi.fn(async () => false) });
    expect((await registerBuyFee(body(), "u1", deps)).body.error).toBe("bad signature");
    expect(await deps.store.get("42")).toBeNull();
  });

  it("refuses a second registration for the same order", async () => {
    const deps = setup();
    await registerBuyFee(body(), "u1", deps);
    expect((await registerBuyFee(body(), "u1", deps)).status).toBe(409);
  });
});

describe("collectBuyFee", () => {
  async function registered(order: Partial<BuyFeeOrder> = {}, overrides: Partial<BuyFeeDeps> = {}) {
    const deps = setup(order, overrides);
    await deps.store.add({ orderId: "42", userId: "u1", auth: signed(), status: "pending" });
    return deps;
  }

  it("charges a completed order's fee from the fee wallet and records the hash", async () => {
    const deps = await registered({ status: "completed" });
    expect(await collectBuyFee("42", deps)).toBe("collected");
    expect(deps.submit).toHaveBeenCalledWith(transferWithAuthorizationData(signed()));
    expect(await deps.store.get("42")).toMatchObject({ status: "collected", txHash: "0xfee" });
  });

  it("does not send while the order is open", async () => {
    for (const status of ["placed", "accepted", "paid"] as const) {
      const deps = await registered({ status });
      expect(await collectBuyFee("42", deps)).toBe("pending");
      expect(deps.submit).not.toHaveBeenCalled();
    }
  });

  it("drops a cancelled order's fee, and an expired authorization", async () => {
    const cancelled = await registered({ status: "cancelled" });
    expect(await collectBuyFee("42", cancelled)).toBe("dropped");
    const expired = await registered({ status: "completed" }, { nowSeconds: () => NOW + 2 * 86_400 });
    expect(await collectBuyFee("42", expired)).toBe("dropped");
    expect(expired.submit).not.toHaveBeenCalled();
  });

  it("stays pending without sending when the balance cannot cover it", async () => {
    const deps = await registered({ status: "completed" }, { usdcBalance: vi.fn(async () => 499_999n) });
    expect(await collectBuyFee("42", deps)).toBe("pending");
    expect(deps.submit).not.toHaveBeenCalled();
  });

  it("never sends a spent authorization: spent without our transaction means the user cancelled it", async () => {
    const deps = await registered({ status: "completed" }, { authorizationUsed: vi.fn(async () => true) });
    expect(await collectBuyFee("42", deps)).toBe("dropped");
    expect(deps.submit).not.toHaveBeenCalled();
    expect(await collectBuyFee("42", deps)).toBe("dropped");
  });

  it("answers already once collected", async () => {
    const deps = await registered({ status: "completed" });
    expect(await collectBuyFee("42", deps)).toBe("collected");
    expect(await collectBuyFee("42", deps)).toBe("already");
  });

  it("waits on a sent transaction without a receipt instead of sending again", async () => {
    let now = NOW;
    const deps = await registered(
      { status: "completed" },
      { submit: vi.fn(async () => ({ hash: "0xslow" as Hex, status: "timeout" as const })), nowSeconds: () => now },
    );
    expect(await collectBuyFee("42", deps)).toBe("pending");
    expect(await deps.store.get("42")).toMatchObject({ txHash: "0xslow", sentAt: NOW });

    now = NOW + 60;
    expect(await collectBuyFee("42", deps)).toBe("pending");
    expect(deps.submit).toHaveBeenCalledTimes(1);

    vi.mocked(deps.receiptStatus).mockResolvedValue("success");
    expect(await collectBuyFee("42", deps)).toBe("collected");
    expect(await deps.store.get("42")).toMatchObject({ status: "collected", txHash: "0xslow" });
  });

  it("sends again once a transaction has had no receipt for 10 minutes", async () => {
    let now = NOW;
    const deps = await registered(
      { status: "completed" },
      { submit: vi.fn(async () => ({ hash: "0xlost" as Hex, status: "timeout" as const })), nowSeconds: () => now },
    );
    await collectBuyFee("42", deps);
    now = NOW + 601;
    await collectBuyFee("42", deps);
    expect(deps.submit).toHaveBeenCalledTimes(2);
  });

  it("leaves it pending when the send reverts, and gives up after 3 reverts", async () => {
    const deps = await registered({ status: "completed" }, { submit: vi.fn(async () => ({ hash: "0xfee" as Hex, status: "reverted" as const })) });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await collectBuyFee("42", deps)).toBe("pending");
    expect(await collectBuyFee("42", deps)).toBe("pending");
    expect((await deps.store.get("42"))?.status).toBe("pending");
    expect(await collectBuyFee("42", deps)).toBe("dropped");
    expect(await deps.store.get("42")).toMatchObject({ status: "dropped", reverts: 3 });
    expect(await deps.store.pending()).toEqual([]);
  });

  it("stays pending while p2p.me does not know the order, and refuses to register it", async () => {
    const deps = await registered({ status: "completed" });
    vi.mocked(deps.getOrder).mockResolvedValue(null);
    expect(await collectBuyFee("42", deps)).toBe("pending");
    const fresh = setup({}, { getOrder: vi.fn(async () => null) });
    expect((await registerBuyFee(body(), "user-1", fresh)).status).toBe(404);
  });

  it("skips an order another collector holds", async () => {
    const deps = await registered({ status: "completed" });
    await deps.store.lock("42", 60_000);
    expect(await collectBuyFee("42", deps)).toBe("busy");
    expect(deps.submit).not.toHaveBeenCalled();
  });

  it("only lets the order's owner ask", async () => {
    const deps = await registered({ status: "completed" });
    expect((await collectBuyFeeFor({ orderId: "42" }, "u2", deps)).status).toBe(403);
    expect(await collectBuyFeeFor({ orderId: "42" }, "u1", deps)).toEqual({ status: 200, body: { outcome: "collected" } });
    expect((await collectBuyFeeFor({ orderId: "7" }, "u1", deps)).status).toBe(404);
  });
});

describe("sweepBuyFees", () => {
  it("tries every pending fee and counts the ones collected", async () => {
    const deps = setup({}, {
      getOrder: vi.fn(async (id: bigint) => ({ type: "buy" as const, status: id === 1n ? ("completed" as const) : ("paid" as const), user: USER, usdcAmount: 100_000_000n })),
    });
    await deps.store.add({ orderId: "1", userId: "u1", auth: signed(), status: "pending" });
    await deps.store.add({ orderId: "2", userId: "u1", auth: signed(), status: "pending" });
    expect(await sweepBuyFees(deps)).toBe(1);
    expect((await deps.store.pending()).map((r) => r.orderId)).toEqual(["2"]);
  });
});

describe("a QR pay order's fee", () => {
  it("registers, and is collected only once the order completes", async () => {
    const deps = setup({ type: "pay" });
    expect((await registerBuyFee(body(), "u1", deps)).status).toBe(200);
    vi.mocked(deps.getOrder).mockResolvedValue({ type: "pay", status: "paid", user: USER, usdcAmount: 100_000_000n, currency: "BRL" });
    expect(await collectBuyFee("42", deps)).toBe("pending");
    vi.mocked(deps.getOrder).mockResolvedValue({ type: "pay", status: "completed", user: USER, usdcAmount: 100_000_000n, currency: "BRL" });
    expect(await collectBuyFee("42", deps)).toBe("collected");
  });

  it("is never charged when the order is cancelled", async () => {
    const deps = setup({ type: "pay" });
    await registerBuyFee(body(), "u1", deps);
    vi.mocked(deps.getOrder).mockResolvedValue({ type: "pay", status: "cancelled", user: USER, usdcAmount: 100_000_000n, currency: "BRL" });
    expect(await collectBuyFee("42", deps)).toBe("dropped");
    expect(await sweepBuyFees(deps)).toBe(0);
    expect(deps.submit).not.toHaveBeenCalled();
  });

  it("waives the minimum by p2p.me's pay fee, not its buy fee", async () => {
    const fees = { smallOrderThreshold: 10_000_000n, smallOrderFixedFeeBuy: 0n, smallOrderFixedFeeSell: 0n, smallOrderFixedFeePay: 50_000n };
    const deps = setup({ type: "pay", usdcAmount: 5_000_000n }, { getFeeConfig: vi.fn(async () => fees) });
    expect((await registerBuyFee(body(signed({ value: 30_000n })), "u1", deps)).status).toBe(200);
  });
});
