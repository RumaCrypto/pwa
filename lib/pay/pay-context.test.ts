import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Address, WalletClient } from "viem";
import { fromNumber } from "@/lib/money/money";

const USER = "0x1111111111111111111111111111111111111111" as Address;

const mocks = vi.hoisted(() => ({ place: vi.fn(), submit: vi.fn() }));

vi.mock("@/lib/fees/ramp-fee", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/fees/ramp-fee")>();
  const on = { enabled: true, bps: 50, minCents: 10n, treasury: "0x2222222222222222222222222222222222222222" as const };
  return {
    ...actual,
    RAMP_FEE: on,
    feeCharge: (fee: Parameters<typeof actual.feeCharge>[0]) => actual.feeCharge(fee, on),
  };
});
vi.mock("@/lib/send/p2p-orders", () => ({ getP2pOrders: () => ({}) }));
vi.mock("./order-execution", () => ({ placePayOrder: mocks.place, submitScannedPayout: mocks.submit }));

import { PayProvider, usePay } from "./pay-context";
import { buildPayQuote } from "./quote";

function pay() {
  let value: ReturnType<typeof usePay> | undefined;
  const Probe = () => {
    value = usePay();
    return null;
  };
  renderToStaticMarkup(createElement(PayProvider, null, createElement(Probe)));
  return value!;
}

const walletClient = {} as WalletClient;

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  });
  mocks.place.mockReset().mockResolvedValue({ orderId: 42n, txHash: "0xabc" });
  mocks.submit.mockReset().mockResolvedValue(undefined);
});

const place = () =>
  pay().placeOrder({
    quote: buildPayQuote(fromNumber(108, "BRL"), 5.4, "BR"),
    walletClient,
    userAddress: USER,
  });

describe("a QR payment's fee", () => {
  it("is not marked charged when the payout details go out", async () => {
    await place();
    pay().updateOrder("42", { phase: "awaiting_scan", merchantPubkey: "pub" });
    const order = await pay().submitScannedAddress({ orderId: "42", paymentAddress: "pix", walletClient });

    expect(mocks.submit).toHaveBeenCalledTimes(1);
    expect(order.phase).toBe("awaiting_completion");
    expect(order.rumaFeeCharged).toBeFalsy();
  });

  it("is not charged when placing, and the order keeps the wallet that owes it", async () => {
    const order = await place();
    expect(order.rumaFeeCharged).toBeFalsy();
    expect(pay().getOrder("42")).toMatchObject({ userAddress: USER, phase: "awaiting_merchant" });
  });
});
