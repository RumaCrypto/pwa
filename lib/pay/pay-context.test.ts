import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Address, Hex, WalletClient } from "viem";
import { fromNumber } from "@/lib/money/money";

const TREASURY = "0x2222222222222222222222222222222222222222";
const USER = "0x1111111111111111111111111111111111111111" as Address;
const SIG = `0x${"ab".repeat(65)}` as Hex;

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
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: true })));
  mocks.place.mockReset().mockResolvedValue({ orderId: 42n, txHash: "0xabc" });
  mocks.submit.mockReset().mockResolvedValue(undefined);
});

const place = (signTypedData = vi.fn(async () => SIG)) =>
  pay().placeOrder({
    quote: buildPayQuote(fromNumber(108, "BRL"), 5.4, "BR"),
    walletClient,
    userAddress: USER,
    signTypedData,
    getToken: async () => "tok",
  });

it("a QR payment accepts no worse a price than the one shown", async () => {
  await place();
  expect(mocks.place).toHaveBeenCalledWith(expect.objectContaining({ usdcAmount: 20_000_000n, fiatAmountLimit: 107_995_000n }));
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

  it("is signed when placing and handed to the server, which collects on completion", async () => {
    const order = await place();

    expect(order.buyFee).toMatchObject({ registered: true, auth: { from: USER, to: TREASURY, value: "100000" } });
    expect(fetch).toHaveBeenCalledWith("/api/fees/buy", expect.objectContaining({ method: "POST" }));
    expect(pay().getOrder("42")?.buyFee).toEqual(order.buyFee);
  });

  it("places no order when the signature is rejected", async () => {
    const reject = vi.fn(async () => {
      throw new Error("User rejected");
    });
    await expect(place(reject)).rejects.toThrow("User rejected");
    expect(mocks.place).not.toHaveBeenCalled();
  });
});
