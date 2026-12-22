import { describe, expect, it } from "vitest";
import { convert } from "@/lib/money/money";
import { usdcUnitsToMoney } from "./units";
import { entryAmounts } from "./entry-amounts";

const usd = (units: bigint) => usdcUnitsToMoney(units);
const brl = (units: bigint) => convert(usdcUnitsToMoney(units), 5.64, "BRL");

describe("entryAmounts", () => {
  it("adds gas to a send so the total is what left the balance", () => {
    const a = entryAmounts({ units: -150_000n, networkCost: 8_000n, balanceAfter: 1_200_000n }, usd);
    expect(a.total.amount).toBe(-16n);
    expect(a.moved.amount).toBe(-15n);
    expect(a.cost.amount).toBe(1n);
  });

  it("makes the total the gap between the two shown balances in another currency", () => {
    const after = 1_200_000n;
    const entry = { units: -150_000n, networkCost: 8_000n, balanceAfter: after };
    const a = entryAmounts(entry, brl);
    const before = brl(after + 158_000n);
    expect(brl(after).amount - before.amount).toBe(a.total.amount);
    expect(a.moved.amount - a.cost.amount).toBe(a.total.amount);
  });

  it("works without gas or a known balance", () => {
    const a = entryAmounts({ units: 2_500_000n }, usd);
    expect([a.total.amount, a.moved.amount, a.cost.amount]).toEqual([250n, 250n, 0n]);
  });
});
