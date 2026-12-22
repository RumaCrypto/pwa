import { describe, expect, it } from "vitest";
import { fromMinor } from "@/lib/money/money";
import type { ActivityEntry } from "./activity";
import { foldNetworkCosts, isNetworkCostRecipient } from "./network-cost";

const GAS = "0x4337ff05c84b9a80ea0a78dbe7b8e102f66d4c08";
const ROSA = "0x5555555555555555555555555555555555555555";

const entry = (id: string, hash: string, counterparty: string, units: bigint, balanceAfter?: bigint): ActivityEntry => ({
  id,
  hash,
  kind: units < 0n ? "sent" : "received",
  counterparty,
  amount: fromMinor(units / 10_000n, "USD"),
  status: "delivered",
  occurredAt: new Date(0),
  units,
  balanceAfter,
});

describe("foldNetworkCosts", () => {
  it("folds a gas payment into the send it paid for, keeping the later balance", () => {
    const rows = foldNetworkCosts([
      entry("gas", "0xa", GAS, -2_000n, 1_198_000n),
      entry("send", "0xa", ROSA, -150_000n, 1_200_000n),
      entry("older", "0xb", ROSA, 1_350_000n, 1_350_000n),
    ]);
    expect(rows.map((r) => [r.id, r.networkCost, r.balanceAfter])).toEqual([
      ["send", 2_000n, 1_198_000n],
      ["older", undefined, 1_350_000n],
    ]);
  });

  it("keeps a gas payment alone in its transaction as its own row", () => {
    const rows = foldNetworkCosts([entry("gas", "0xc", GAS, -2_000n, 5n)]);
    expect(rows.map((r) => r.id)).toEqual(["gas"]);
  });

  it("recognises the gas recipients in any case", () => {
    expect(isNetworkCostRecipient(GAS.toUpperCase().replace("0X", "0x"))).toBe(true);
    expect(isNetworkCostRecipient(ROSA)).toBe(false);
  });
});
