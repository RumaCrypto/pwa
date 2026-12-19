import { createElement, type ComponentType, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Address, Hex, WalletClient } from "viem";
import type { Contact } from "@/lib/contacts/contacts";
import { fromNumber } from "@/lib/money/money";

const TREASURY = "0x2222222222222222222222222222222222222222";
const USER = "0x1111111111111111111111111111111111111111" as Address;
const SIG = `0x${"ab".repeat(65)}` as Hex;

const mocks = vi.hoisted(() => ({ place: vi.fn(), transfer: vi.fn() }));

vi.mock("@/lib/fees/ramp-fee", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/fees/ramp-fee")>();
  const on = { enabled: true, bps: 50, minCents: 10n, treasury: "0x2222222222222222222222222222222222222222" as const };
  return { ...actual, RAMP_FEE: on, feeCharge: (fee: Parameters<typeof actual.feeCharge>[0]) => actual.feeCharge(fee, on) };
});
vi.mock("./p2p-orders", () => ({ getP2pOrders: () => ({}) }));
vi.mock("./order-execution", () => ({ placeSellOrder: mocks.place, sendUsdcTransfer: mocks.transfer }));

import { SendProvider, useSend } from "./send-context";
import { WithdrawProvider, useWithdraw } from "@/lib/withdraw/withdraw-context";
import { buildQuote } from "./quote";

function contextOf<T>(Provider: ComponentType<{ children: ReactNode }>, useIt: () => T): T {
  let value: T | undefined;
  const Probe = () => {
    value = useIt();
    return null;
  };
  renderToStaticMarkup(createElement(Provider, null, createElement(Probe)));
  return value!;
}
const send = () => contextOf(SendProvider, useSend);
const withdraw = () => contextOf(WithdrawProvider, useWithdraw);

const sign = vi.fn(async () => SIG);
const common = { walletClient: {} as WalletClient, userAddress: USER, signTypedData: sign, getToken: async () => "tok" };
const quote = buildQuote(fromNumber(20, "USD"), 5.4, "BRL");
const contact = { id: "c1", country: "BR", payout: { kind: "local", reference: "pix" } } as unknown as Contact;

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: true })));
  sign.mockReset().mockResolvedValue(SIG);
  mocks.place.mockReset().mockResolvedValue({ orderId: 42n, txHash: "0xabc" });
  mocks.transfer.mockReset().mockResolvedValue("0xdef");
});

describe.each([
  ["a send to a contact", () => send().placeOrder({ ...common, quote, contact }), send],
  ["a bank withdrawal", () => withdraw().placeOrder({ ...common, quote, country: "BR", payoutReference: "pix" }), withdraw],
] as const)("%s", (_name, place, context) => {
  it("signs Ruma's fee and hands it to the server, which collects on completion", async () => {
    const order = await place();
    expect(order.buyFee).toMatchObject({ registered: true, auth: { from: USER, to: TREASURY, value: "100000" } });
    expect(fetch).toHaveBeenCalledWith("/api/fees/buy", expect.objectContaining({ method: "POST" }));
  });

  it("accepts no less than the price shown", async () => {
    await place();
    expect(mocks.place).toHaveBeenCalledWith(expect.objectContaining({ usdcAmount: 20_000_000n, fiatAmountLimit: 107_995_000n }));
  });

  it("keeps the authorization and the charged mark once stored", async () => {
    const order = await place();
    context().updateOrder("42", { phase: "completed", rumaFeeCharged: true });
    expect(context().getOrder("42")).toMatchObject({ buyFee: order.buyFee, rumaFeeCharged: true });
  });

  it("places no order when the signature is rejected", async () => {
    sign.mockRejectedValueOnce(new Error("User rejected"));
    await expect(place()).rejects.toThrow("User rejected");
    expect(mocks.place).not.toHaveBeenCalled();
  });
});

it("a transfer to a Ruma contact signs no fee", async () => {
  const ruma = { ...contact, payout: { kind: "ruma", reference: USER } } as unknown as Contact;
  const free = buildQuote(fromNumber(20, "USD"), 1, "USD", { fee: "none" });
  const order = await send().placeOrder({ ...common, quote: free, contact: ruma });
  expect(order.buyFee).toBeUndefined();
  expect(sign).not.toHaveBeenCalled();
});
