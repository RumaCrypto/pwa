import { describe, expect, it, vi } from "vitest";
import { decodeFunctionData, type WalletClient } from "viem";
import type { OrdersClient } from "@p2pdotme/sdk/orders";

import { erc20TransferAbi, USDC_ADDRESS_BASE } from "@/lib/usdc";
import { NotEnoughUsdcForFee, confirmUsdcTransfer, sendUsdcTransfer, submitPayoutAddress } from "./order-execution";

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
  const TREASURY = "0x7777777777777777777777777777777777777777" as const;
  const DIAMOND = "0x4cad6eC90e65baBec9335cAd728DDC610c316368" as const;
  const PREPARED = { to: DIAMOND, data: "0x1234" as const, value: 0n };
  const ok = <T,>(value: T) => ({ isErr: () => false, value });

  function setup(balance = 100_000_000n) {
    const order: string[] = [];
    const orders = {
      setSellOrderUpiWithFiat: {
        prepare: vi.fn(async () => ok(PREPARED)),
        execute: vi.fn(async () => ok({ hash: "0xdirect" })),
      },
    } as unknown as OrdersClient;
    const deps = {
      ensureAllowance: vi.fn(async () => {
        order.push("allowance");
        return { user: FROM, actualUsdcAmount: 10_000_000n };
      }),
      balanceOf: vi.fn(async () => balance),
    };
    const sendBatch = vi.fn(async () => {
      order.push("batch");
      return "0xbatch" as const;
    });
    const params = {
      orders,
      walletClient: {} as WalletClient,
      orderId: 42n,
      merchantPublicKey: "pub",
      paymentAddress: "pix",
      sendBatch,
    };
    return { orders, deps, sendBatch, params, order };
  }

  it("sends Ruma's fee and the payout details as one operation, after the allowance", async () => {
    const { orders, deps, sendBatch, params, order } = setup();
    await submitPayoutAddress({ ...params, fee: { amount: 100_000n, treasury: TREASURY } }, deps);

    expect(order).toEqual(["allowance", "batch"]);
    expect(orders.setSellOrderUpiWithFiat.prepare).toHaveBeenCalledWith({ orderId: 42n, paymentAddress: "pix", merchantPublicKey: "pub", updatedFiatAmount: 0n });
    expect(orders.setSellOrderUpiWithFiat.execute).not.toHaveBeenCalled();
    const [[calls]] = sendBatch.mock.calls as unknown as [[{ to: string; data: `0x${string}`; value: bigint }[]]];
    expect(calls).toHaveLength(2);
    expect(calls[0].to).toBe(USDC_ADDRESS_BASE);
    expect(decodeFunctionData({ abi: erc20TransferAbi, data: calls[0].data }).args).toEqual([TREASURY, 100_000n]);
    expect(calls[1]).toEqual(PREPARED);
  });

  it("sends the payout details alone without a fee", async () => {
    const { orders, deps, sendBatch, params } = setup();
    await submitPayoutAddress({ ...params, fee: null }, deps);
    await submitPayoutAddress({ ...params, fee: { amount: 0n, treasury: TREASURY } }, deps);
    expect(orders.setSellOrderUpiWithFiat.execute).toHaveBeenCalledTimes(2);
    expect(sendBatch).not.toHaveBeenCalled();
  });

  it("signs nothing when the balance cannot cover the pull and the fee", async () => {
    const { deps, sendBatch, params } = setup(10_099_999n);
    const error = await submitPayoutAddress({ ...params, fee: { amount: 100_000n, treasury: TREASURY } }, deps).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotEnoughUsdcForFee);
    expect((error as NotEnoughUsdcForFee).needed).toBe(10_100_000n);
    expect(sendBatch).not.toHaveBeenCalled();
  });

  it("refuses a fee without a batch sender rather than charging it apart", async () => {
    const { orders, deps, params } = setup();
    await expect(submitPayoutAddress({ ...params, sendBatch: null, fee: { amount: 100_000n, treasury: TREASURY } }, deps)).rejects.toThrow(/Pimlico/);
    expect(orders.setSellOrderUpiWithFiat.execute).not.toHaveBeenCalled();
  });

  it("passes a refused batch on", async () => {
    const { deps, sendBatch, params } = setup();
    sendBatch.mockRejectedValueOnce(new Error("rejected"));
    await expect(submitPayoutAddress({ ...params, fee: { amount: 100_000n, treasury: TREASURY } }, deps)).rejects.toThrow("rejected");
  });
});
