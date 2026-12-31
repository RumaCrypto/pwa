import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Address, Hex } from "viem";
import type { Contact } from "@/lib/contacts/contacts";

const contacts = vi.hoisted(() => ({ list: [] as unknown[] }));
vi.mock("@/lib/contacts/contacts-context", () => ({ useContacts: () => ({ contacts: contacts.list }) }));
vi.mock("./p2p-orders", () => ({ getP2pOrders: () => ({}) }));

import { SendProvider, useSend } from "./send-context";

const MARIO = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045" as Address;
const HASH: Hex = `0x${"ab".repeat(32)}`;
const paidAt = new Date("2026-12-31T12:00:00Z");
const transfer = { txHash: HASH, address: MARIO, units: 20_050_000n, paidAt, networkCost: "paid:1200" };

function send() {
  let value: ReturnType<typeof useSend> | undefined;
  const Probe = () => {
    value = useSend();
    return null;
  };
  renderToStaticMarkup(createElement(SendProvider, null, createElement(Probe)));
  return value!;
}

const stored = () => JSON.parse(localStorage.getItem("ruma-orders") ?? "[]") as unknown[];

beforeEach(() => {
  contacts.list = [];
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  });
});

describe("recordRumaTransfer", () => {
  it("stores a completed Ruma order with the exact amount", () => {
    const order = send().recordRumaTransfer(transfer);
    expect(order).toMatchObject({
      kind: "ruma",
      id: HASH,
      placeTxHash: HASH,
      contactId: `scan:${MARIO}`,
      phase: "completed",
      createdAt: paidAt,
      completedAt: paidAt,
      networkCost: "paid:1200",
      actualUsdcAmount: 20_050_000n,
    });
    expect(order.quote).toMatchObject({ send: { amount: 2005n, currency: "USD" }, fee: { amount: 0n }, total: { amount: 2005n } });
    expect(send().getOrder(HASH)).toMatchObject({ kind: "ruma", phase: "completed", networkCost: "paid:1200", completedAt: paidAt });
  });

  it("uses the saved contact with that address", () => {
    const mario: Contact = { id: "mario", name: "Mario", country: "CO", payout: { kind: "ruma", reference: MARIO.toLowerCase() } };
    contacts.list = [mario];
    expect(send().recordRumaTransfer(transfer).contactId).toBe("mario");
  });

  it("writes the scan id so it can be read back from a lowercase address", () => {
    expect(send().recordRumaTransfer({ ...transfer, address: MARIO.toLowerCase() as Address }).contactId).toBe(`scan:${MARIO}`);
  });

  it("keeps one order per transaction", () => {
    const first = send().recordRumaTransfer(transfer);
    const again = send().recordRumaTransfer({ ...transfer, paidAt: new Date() });
    expect(again).toEqual(send().getOrder(first.id));
    expect(again.completedAt).toEqual(paidAt);
    expect(stored()).toHaveLength(1);
  });

  it("still returns the order when it can't be stored: the money already moved", () => {
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    localStorage.setItem = () => { throw new Error("full"); };
    expect(send().recordRumaTransfer(transfer)).toMatchObject({ id: HASH, phase: "completed" });
  });
});
