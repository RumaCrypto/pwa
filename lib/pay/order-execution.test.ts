import { describe, expect, it, vi } from "vitest";
import type { WalletClient } from "viem";
import type { OrdersClient } from "@p2pdotme/sdk/orders";
import { NotEnoughUsdcForFee } from "@/lib/send/approval";
import { submitScannedPayout } from "./order-execution";

const USER = "0x1111111111111111111111111111111111111111" as const;
const PREPARED = { to: "0x4cad6eC90e65baBec9335cAd728DDC610c316368" as const, data: "0x1234" as const, value: 0n };
const PAYOUT = { orderId: 42n, paymentAddress: "pix", merchantPublicKey: "pub", updatedFiatAmount: 0n };

function setup(balance = 100_000_000n) {
  const prepare = vi.fn(async () => ({ isErr: () => false, value: PREPARED }));
  const execute = vi.fn(async () => ({ isErr: () => false, value: { hash: "0xdirect" } }));
  const sendBatch = vi.fn(async () => "0xbatch" as const);
  const deps = {
    ensureAllowance: vi.fn(async () => ({ user: USER, actualUsdcAmount: 10_000_000n })),
    balanceOf: vi.fn(async () => balance),
  };
  const params = {
    orders: { setSellOrderUpiWithFiat: { prepare, execute } } as unknown as OrdersClient,
    walletClient: {} as WalletClient,
    orderId: 42n,
    merchantPublicKey: "pub",
    paymentAddress: "pix",
    rumaFee: 100_000n,
    sendBatch,
  };
  return { prepare, execute, sendBatch, deps, params };
}

describe("submitScannedPayout", () => {
  it("sends only the payout details through Pimlico, with no USDC transfer", async () => {
    const { prepare, execute, sendBatch, deps, params } = setup();
    await submitScannedPayout(params, deps);
    expect(prepare).toHaveBeenCalledWith(PAYOUT);
    expect(sendBatch).toHaveBeenCalledExactlyOnceWith([PREPARED]);
    expect(execute).not.toHaveBeenCalled();
  });

  it("sends them from the wallet without Pimlico", async () => {
    const { execute, deps, params } = setup();
    await submitScannedPayout({ ...params, sendBatch: null }, deps);
    expect(execute).toHaveBeenCalledWith(expect.objectContaining(PAYOUT));
  });

  it("sends nothing when the balance cannot cover the order and the fee due on completion", async () => {
    const { sendBatch, deps, params } = setup(10_099_999n);
    await expect(submitScannedPayout(params, deps)).rejects.toBeInstanceOf(NotEnoughUsdcForFee);
    expect(sendBatch).not.toHaveBeenCalled();
  });
});
