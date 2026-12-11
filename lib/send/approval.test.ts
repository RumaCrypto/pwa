import { describe, expect, it, vi } from "vitest";
import type { Address, WalletClient } from "viem";
import { approvalAmount, ensureAllowanceBeforePlacing, ensureAllowanceForPlacedOrder, ensureUsdcAllowance, expectedPull } from "./approval";

const USER = "0x65a1501669943F82A8FFf66AE419CBfF03934ba5" as Address;
/** The slice of neverthrow's Result the code reads. */
const ok = <T>(value: T) => ({ isErr: () => false, isOk: () => true, value });
const err = (error: Error) => ({ isErr: () => true, isOk: () => false, error });

describe("approvalAmount", () => {
  it("approves up to the user's sell limit so later orders skip the approval", () => {
    expect(approvalAmount(5_000_000n, 200)).toBe(200_000_000n);
  });

  it("approves the order amount when it is above the limit", () => {
    expect(approvalAmount(300_000_000n, 200)).toBe(300_000_000n);
  });

  it("falls back to the exact order amount when the limit is unknown or unusable", () => {
    expect(approvalAmount(5_000_000n, null)).toBe(5_000_000n);
    expect(approvalAmount(5_000_000n, 0)).toBe(5_000_000n);
    expect(approvalAmount(5_000_000n, Number.NaN)).toBe(5_000_000n);
  });

  it("rounds a fractional limit down to whole micro-USDC", () => {
    expect(approvalAmount(1n, 12.3456789)).toBe(12_345_678n);
  });
});

describe("ensureUsdcAllowance", () => {
  function setup({ allowance, sellLimit }: { allowance: bigint; sellLimit: number | null }) {
    const profile = {
      getUsdcAllowance: vi.fn(async () => ok(allowance)),
      getTxLimits: vi.fn(async () => (sellLimit === null ? err(new Error("rpc down")) : ok({ buyLimit: 0, sellLimit }))),
    };
    const orders = { approveUsdc: { execute: vi.fn(async () => ok({ hash: "0xapprove" })) } };
    const run = (usdcAmount: bigint) =>
      ensureUsdcAllowance(
        { orders: orders as never, walletClient: {} as WalletClient, userAddress: USER, currency: "COP" as never, usdcAmount },
        { profile: profile as never },
      );
    return { profile, orders, run };
  }

  it("does not approve when the current allowance already covers the order", async () => {
    const { orders, run } = setup({ allowance: 10_000_000n, sellLimit: 200 });
    await run(5_000_000n);
    expect(orders.approveUsdc.execute).not.toHaveBeenCalled();
  });

  it("approves up to the sell limit when the allowance falls short", async () => {
    const { orders, run } = setup({ allowance: 0n, sellLimit: 200 });
    await run(5_000_000n);
    expect(orders.approveUsdc.execute).toHaveBeenCalledWith(expect.objectContaining({ amount: 200_000_000n, waitForReceipt: true }));
  });

  it("approves the exact amount when the limit cannot be read", async () => {
    const { orders, run } = setup({ allowance: 0n, sellLimit: null });
    await run(5_000_000n);
    expect(orders.approveUsdc.execute).toHaveBeenCalledWith(expect.objectContaining({ amount: 5_000_000n }));
  });

  it("throws when the approval fails", async () => {
    const { orders, run } = setup({ allowance: 0n, sellLimit: 200 });
    orders.approveUsdc.execute.mockResolvedValueOnce(err(new Error("rejected")) as never);
    await expect(run(5_000_000n)).rejects.toThrow("rejected");
  });
});

/** ARS's small-order fees as p2p.me configured them: 0.05 USDC on orders of 10 USDC or less. */
const ARS_FEES = {
  smallOrderThreshold: 10_000_000n,
  smallOrderFixedFeeBuy: 0n,
  smallOrderFixedFeeSell: 50_000n,
  smallOrderFixedFeePay: 50_000n,
};

describe("expectedPull", () => {
  it("adds the small-order fee to a SELL or PAY order at or below the threshold", () => {
    expect(expectedPull(6_000_000n, 1, ARS_FEES)).toBe(6_050_000n);
    expect(expectedPull(10_000_000n, 2, { ...ARS_FEES, smallOrderFixedFeePay: 70_000n })).toBe(10_070_000n);
  });

  it("charges no fee above the threshold", () => {
    expect(expectedPull(30_000_000n, 1, ARS_FEES)).toBe(30_000_000n);
  });

  it("falls back to the bare amount when the fee config is unknown", () => {
    expect(expectedPull(6_000_000n, 1, null)).toBe(6_000_000n);
  });
});

describe("fee-aware approvals", () => {
  function setup({ allowance, fees = ok(ARS_FEES) as unknown }: { allowance: bigint; fees?: unknown }) {
    const profile = {
      getUsdcAllowance: vi.fn(async () => ok(allowance)),
      // No sell limit, so the approval is the exact figure under test.
      getTxLimits: vi.fn(async () => err(new Error("rpc down"))),
    };
    const orders = {
      approveUsdc: { execute: vi.fn(async () => ok({ hash: "0xapprove" })) },
      getFeeConfig: vi.fn(async () => fees),
      getOrder: vi.fn(async () => ok({ user: USER, currency: "ARS", actualUsdcAmount: 6_050_000n })),
    };
    return { profile, orders };
  }

  it("approves the order plus its fee before placing a small sell order", async () => {
    const { profile, orders } = setup({ allowance: 0n });
    await ensureAllowanceBeforePlacing(
      { orders: orders as never, walletClient: {} as WalletClient, userAddress: USER, currency: "ARS" as never, usdcAmount: 6_000_000n, orderType: 1 },
      { profile: profile as never },
    );
    expect(orders.getFeeConfig).toHaveBeenCalledWith({ currency: "ARS" });
    expect(orders.approveUsdc.execute).toHaveBeenCalledWith(expect.objectContaining({ amount: 6_050_000n }));
  });

  it("refuses to place when the balance can't cover pull, Ruma's fee and gas", async () => {
    const { profile, orders } = setup({ allowance: 0n });
    // 6 + 0.05 small-order + 0.10 Ruma + 0.02 gas = 6.17 USDC
    const balanceOf = vi.fn(async () => 6_169_999n);
    await expect(
      ensureAllowanceBeforePlacing(
        { orders: orders as never, walletClient: {} as WalletClient, userAddress: USER, currency: "ARS" as never, usdcAmount: 6_000_000n, orderType: 1, rumaFee: 100_000n },
        { profile: profile as never, balanceOf },
      ),
    ).rejects.toMatchObject({ name: "NotEnoughUsdcForFee", needed: 6_170_000n });
    expect(orders.approveUsdc.execute).not.toHaveBeenCalled();
  });

  it("places when the balance covers everything, and skips the check without a fee", async () => {
    const { profile, orders } = setup({ allowance: 0n });
    const balanceOf = vi.fn(async () => 6_170_000n);
    const params = { orders: orders as never, walletClient: {} as WalletClient, userAddress: USER, currency: "ARS" as never, usdcAmount: 6_000_000n, orderType: 1 as const };
    await ensureAllowanceBeforePlacing({ ...params, rumaFee: 100_000n }, { profile: profile as never, balanceOf });
    await ensureAllowanceBeforePlacing(params, { profile: profile as never, balanceOf: vi.fn(async () => 0n) });
    expect(orders.approveUsdc.execute).toHaveBeenCalledTimes(2);
  });

  it("tops up an allowance that covers the amount but not the fee before the payout pull", async () => {
    const { profile, orders } = setup({ allowance: 6_000_000n });
    await ensureAllowanceForPlacedOrder({ orders: orders as never, walletClient: {} as WalletClient, orderId: 900765n }, { profile: profile as never });
    expect(orders.getOrder).toHaveBeenCalledWith({ orderId: 900765n });
    expect(orders.approveUsdc.execute).toHaveBeenCalledWith(expect.objectContaining({ amount: 6_050_000n }));
  });

  it("does not approve again when the allowance already covers the actual pull", async () => {
    const { profile, orders } = setup({ allowance: 6_050_000n });
    await ensureAllowanceForPlacedOrder({ orders: orders as never, walletClient: {} as WalletClient, orderId: 1n }, { profile: profile as never });
    expect(orders.approveUsdc.execute).not.toHaveBeenCalled();
  });

  it("refuses to send the payout when the order cannot be read", async () => {
    const { profile, orders } = setup({ allowance: 0n });
    orders.getOrder.mockResolvedValueOnce(err(new Error("rpc down")) as never);
    await expect(
      ensureAllowanceForPlacedOrder({ orders: orders as never, walletClient: {} as WalletClient, orderId: 1n }, { profile: profile as never }),
    ).rejects.toThrow("rpc down");
    expect(orders.approveUsdc.execute).not.toHaveBeenCalled();
  });
});
