import { describe, expect, it, vi } from "vitest";
import type { Address, WalletClient } from "viem";
import { approvalAmount, ensureUsdcAllowance } from "./approval";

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
