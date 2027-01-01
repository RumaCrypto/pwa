import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import type { Address, WalletClient } from "viem";

import type { Contact } from "@/lib/contacts/contacts";

const mocks = vi.hoisted(() => ({ place: vi.fn() }));
vi.mock("./p2p-orders", () => ({ getP2pOrders: () => ({}) }));
vi.mock("./order-execution", () => ({ placeSellOrder: mocks.place, sendUsdcTransfer: vi.fn() }));

import { SendProvider, useSend } from "./send-context";

function send() {
  let value: ReturnType<typeof useSend> | undefined;
  const Probe = () => {
    value = useSend();
    return null;
  };
  renderToStaticMarkup(createElement(SendProvider, null, createElement(Probe)));
  return value!;
}

const contact: Contact = { id: "c1", name: "María", country: "CO", payout: { kind: "local", reference: "3001234567" } };
const quote = {
  send: { amount: 2_000n, currency: "USD" as const },
  fee: { amount: 10n, currency: "USD" as const },
  total: { amount: 2_010n, currency: "USD" as const },
  receive: { amount: 6_935_900n, currency: "COP" as const },
  rate: 3467.95,
};

beforeEach(async () => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  });
  mocks.place.mockReset().mockResolvedValue({ orderId: 42n, txHash: "0xabc" });
  await send().placeOrder({ quote, contact, walletClient: {} as WalletClient, userAddress: "0x1111111111111111111111111111111111111111" as Address });
});

it.each([true, false])("a completed bank send keeps whether Ruma's fee was charged: %s", (rumaFeeCharged) => {
  send().updateOrder("42", { phase: "awaiting_completion", rumaFeeCharged });
  send().updateOrder("42", { phase: "completed", completedAt: new Date() });
  expect(send().getOrder("42")).toMatchObject({ phase: "completed", rumaFeeCharged, quote: { fee: quote.fee } });
});
