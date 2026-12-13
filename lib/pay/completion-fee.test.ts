import { beforeEach, describe, expect, it, vi } from "vitest";
import { decodeFunctionData, type Address } from "viem";
import { NotEnoughUsdcForGas, SponsoredOutcomeUnknown, SponsorshipRefused, type SendBatch } from "@/lib/gas/pimlico/sender";
import { fromNumber } from "@/lib/money/money";
import { USDC_ADDRESS_BASE, erc20TransferAbi } from "@/lib/usdc";
import type { Order } from "./orders";

const TREASURY = "0x2222222222222222222222222222222222222222";
const USER = "0x1111111111111111111111111111111111111111" as Address;

vi.mock("@/lib/fees/ramp-fee", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/fees/ramp-fee")>();
  const on = { enabled: true, bps: 50, minCents: 10n, treasury: "0x2222222222222222222222222222222222222222" as const };
  return { ...actual, RAMP_FEE: on, feeCharge: (fee: Parameters<typeof actual.feeCharge>[0]) => actual.feeCharge(fee, on) };
});

import { chargeCompletionFee } from "./completion-fee";
import { buildPayQuote } from "./quote";

let stored: Order;
beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  stored = {
    id: "42",
    quote: buildPayQuote(fromNumber(108, "BRL"), 5.4, "BR"),
    createdAt: new Date(),
    userAddress: USER,
    p2pOrderId: 42n,
    placeTxHash: "0xabc",
    phase: "completed",
  };
});

function run(sendBatch: SendBatch | null, address: Address = USER) {
  return chargeCompletionFee({
    orderId: "42",
    getOrder: () => stored,
    updateOrder: (_id, patch) => (stored = { ...stored, ...patch }),
    getWallet: async () => ({ address, sendBatch, gasCharges: () => [] }),
  });
}

describe("chargeCompletionFee", () => {
  it("sends the quoted fee to the treasury once the order is completed", async () => {
    const send = vi.fn<SendBatch>(async () => "0xfee");
    expect(await run(send)).toBe("charged");
    const [[calls]] = send.mock.calls;
    expect(calls).toHaveLength(1);
    expect(calls[0].to).toBe(USDC_ADDRESS_BASE);
    expect(decodeFunctionData({ abi: erc20TransferAbi, data: calls[0].data }).args).toEqual([TREASURY, 100_000n]);
    expect(stored.rumaFeeCharged).toBe(true);
  });

  it.each(["awaiting_merchant", "awaiting_scan", "awaiting_completion", "failed"] as const)("charges nothing while the order is %s", async (phase) => {
    stored.phase = phase;
    const send = vi.fn<SendBatch>(async () => "0xfee");
    expect(await run(send)).toBe("skipped");
    expect(send).not.toHaveBeenCalled();
  });

  it("charges once, even when asked twice at the same time or again later", async () => {
    const send = vi.fn<SendBatch>(async () => "0xfee");
    await Promise.all([run(send), run(send)]);
    await run(send);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("never sends again when the outcome is unknown: it may have gone out", async () => {
    const send = vi.fn<SendBatch>(async () => Promise.reject(new SponsoredOutcomeUnknown("0x1")));
    expect(await run(send)).toBe("unknown");
    expect(await run(send)).toBe("skipped");
    expect(send).toHaveBeenCalledTimes(1);
    expect(stored.rumaFeeCharged).toBeFalsy();
  });

  it.each([new SponsorshipRefused("busy"), new NotEnoughUsdcForGas(1n)])("can be tried again when nothing was sent (%s)", async (error) => {
    const send = vi.fn<SendBatch>().mockRejectedValueOnce(error).mockResolvedValueOnce("0xfee");
    expect(await run(send)).toBe("retry");
    expect(await run(send)).toBe("charged");
  });

  it("leaves orders whose fee the server already holds an authorization for", async () => {
    // As stored by the version that signed the fee when placing: no userAddress.
    stored = { ...stored, userAddress: undefined, buyFee: { auth: {}, registered: true } } as Order;
    const send = vi.fn<SendBatch>(async () => "0xfee");
    expect(await run(send)).toBe("skipped");
    expect(send).not.toHaveBeenCalled();
  });

  it("never charges another account on the same device", async () => {
    const send = vi.fn<SendBatch>(async () => "0xfee");
    expect(await run(send, TREASURY)).toBe("skipped");
    stored.userAddress = undefined;
    expect(await run(send)).toBe("skipped");
    expect(send).not.toHaveBeenCalled();
  });
});
