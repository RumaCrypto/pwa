import { describe, expect, it, vi } from "vitest";
import type { WalletClient } from "viem";
import type { OrdersClient } from "@p2pdotme/sdk/orders";

import { erc20TransferAbi, USDC_ADDRESS_BASE } from "@/lib/usdc";
import { NotEnoughUsdcForFee } from "./approval";
import { confirmUsdcTransfer, sendUsdcTransfer, submitPayoutAddress } from "./order-execution";

const FROM = "0x1111111111111111111111111111111111111111" as const;
const TO = "0x5aeda56215b167893e80b4fe645ba6d5bab767de" as const;

/** Stands in for the wallet client's `writeContract`, which normally opens the signer's approval. */
function stubWalletClient(txHash: `0x${string}`): WalletClient {
  const writeContract = vi.fn(async () => txHash);
  return { writeContract } as unknown as WalletClient;
}

describe("sendUsdcTransfer", () => {
  it("submits the USDC contract's transfer and returns its hash without waiting for a block", async () => {
    const walletClient = stubWalletClient("0xabc");

    const hash = await sendUsdcTransfer({ walletClient, userAddress: FROM, to: TO, usdcAmount: 200_000_000n });

    expect(walletClient.writeContract).toHaveBeenCalledWith(
      expect.objectContaining({
        address: USDC_ADDRESS_BASE,
        abi: erc20TransferAbi,
        functionName: "transfer",
        args: [TO, 200_000_000n],
        account: FROM,
      })
    );
    expect(hash).toBe("0xabc");
  });

  it("rejects an invalid recipient without touching the wallet", async () => {
    const walletClient = stubWalletClient("0xabc");

    await expect(
      sendUsdcTransfer({
        walletClient,
        userAddress: FROM,
        // A contact's stored reference isn't re-validated on read, so a
        // corrupted or hand-edited one has to be caught here at send time.
        to: "not-an-address" as unknown as typeof TO,
        usdcAmount: 1n,
      })
    ).rejects.toThrow(/invalid/i);

    expect(walletClient.writeContract).not.toHaveBeenCalled();
  });
});

describe("confirmUsdcTransfer", () => {
  it("resolves to the fee paid, in wei", async () => {
    const waitForReceipt = vi.fn(async () => ({ status: "success" as const, gasUsed: 65_000n, effectiveGasPrice: 1_000_000n }));

    await expect(confirmUsdcTransfer("0xabc", waitForReceipt)).resolves.toEqual({ feeWei: 65_000_000_000n });
    expect(waitForReceipt).toHaveBeenCalledWith({ hash: "0xabc" });
  });

  it("throws when the transfer reverted", async () => {
    const waitForReceipt = vi.fn(async () => ({ status: "reverted" as const, gasUsed: 1n, effectiveGasPrice: 1n }));

    await expect(confirmUsdcTransfer("0xabc", waitForReceipt)).rejects.toThrow(/rejected/i);
  });
});

describe("submitPayoutAddress", () => {
  const balanceOf = vi.fn(async () => 0n);
  const params = { walletClient: {} as WalletClient, orderId: 42n, merchantPublicKey: "pub", paymentAddress: "pix" };
  const ordersWith = (execute: () => Promise<unknown>) => ({ setSellOrderUpiWithFiat: { execute: vi.fn(execute) } }) as unknown as OrdersClient;

  it("sends only the payout details, after the allowance", async () => {
    const steps: string[] = [];
    const orders = ordersWith(async () => (steps.push("payout"), { isErr: () => false }));
    const ensureAllowance = vi.fn(async () => (steps.push("allowance"), { user: FROM, actualUsdcAmount: 10_000_000n }));
    await submitPayoutAddress({ ...params, orders }, { ensureAllowance, balanceOf });

    expect(steps).toEqual(["allowance", "payout"]);
    expect(orders.setSellOrderUpiWithFiat.execute).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: 42n, paymentAddress: "pix", merchantPublicKey: "pub", updatedFiatAmount: 0n }),
    );
  });

  it("goes through Pimlico as a single call when it can, so it stays sponsored and needs no prompt", async () => {
    const prepared = { to: TO, data: "0x1234" as const, value: 0n };
    const prepare = vi.fn(async () => ({ isErr: () => false, value: prepared }));
    const execute = vi.fn();
    const orders = { setSellOrderUpiWithFiat: { prepare, execute } } as unknown as OrdersClient;
    const sendBatch = vi.fn(async () => "0xbatch" as const);
    const ensureAllowance = vi.fn(async () => ({ user: FROM, actualUsdcAmount: 1n }));
    await submitPayoutAddress({ ...params, orders, sendBatch }, { ensureAllowance, balanceOf });

    expect(prepare).toHaveBeenCalledWith({ orderId: 42n, paymentAddress: "pix", merchantPublicKey: "pub", updatedFiatAmount: 0n });
    // Only the payout details: no USDC transfer.
    expect(sendBatch).toHaveBeenCalledWith([prepared]);
    expect(execute).not.toHaveBeenCalled();
  });

  it("sends nothing when the balance cannot cover the order and the fee due on completion", async () => {
    const orders = ordersWith(async () => ({ isErr: () => false }));
    const deps = (balance: bigint) => ({
      ensureAllowance: vi.fn(async () => ({ user: FROM, actualUsdcAmount: 10_000_000n })),
      balanceOf: vi.fn(async () => balance),
    });
    await expect(submitPayoutAddress({ ...params, orders, rumaFee: 100_000n }, deps(10_099_999n))).rejects.toBeInstanceOf(NotEnoughUsdcForFee);
    expect(orders.setSellOrderUpiWithFiat.execute).not.toHaveBeenCalled();

    await submitPayoutAddress({ ...params, orders, rumaFee: 100_000n }, deps(10_100_000n));
    expect(orders.setSellOrderUpiWithFiat.execute).toHaveBeenCalledOnce();
  });

  it("passes a failed send on", async () => {
    const orders = ordersWith(async () => ({ isErr: () => true, error: new Error("rejected") }));
    const ensureAllowance = vi.fn(async () => ({ user: FROM, actualUsdcAmount: 1n }));
    await expect(submitPayoutAddress({ ...params, orders }, { ensureAllowance, balanceOf })).rejects.toThrow("rejected");
  });
});
