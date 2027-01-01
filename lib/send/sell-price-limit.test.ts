import { createElement, type ComponentType, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import type { Address, WalletClient } from "viem";
import type { Contact } from "@/lib/contacts/contacts";
import { fromNumber } from "@/lib/money/money";

const mocks = vi.hoisted(() => ({ place: vi.fn() }));
vi.mock("./p2p-orders", () => ({ getP2pOrders: () => ({}) }));
vi.mock("./order-execution", () => ({ placeSellOrder: mocks.place, sendUsdcTransfer: vi.fn() }));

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

const common = { walletClient: {} as WalletClient, userAddress: "0x1111111111111111111111111111111111111111" as Address };
const quote = buildQuote(fromNumber(20, "USD"), 5.4, "BRL");
const contact = { id: "c1", country: "BR", payout: { kind: "local", reference: "pix" } } as unknown as Contact;

beforeEach(() => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  mocks.place.mockReset().mockResolvedValue({ orderId: 42n, txHash: "0xabc" });
});

it.each([
  ["a send to a contact", () => contextOf(SendProvider, useSend).placeOrder({ ...common, quote, contact })],
  ["a bank withdrawal", () => contextOf(WithdrawProvider, useWithdraw).placeOrder({ ...common, quote, country: "BR", payoutReference: "pix" })],
])("%s accepts no less than the price shown", async (_name, place) => {
  await place();
  expect(mocks.place).toHaveBeenCalledWith(expect.objectContaining({ usdcAmount: 20_000_000n, fiatAmountLimit: 107_995_000n }));
});
