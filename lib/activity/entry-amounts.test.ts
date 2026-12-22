import { describe, expect, it } from "vitest";
import { usdcUnitsToMoney } from "./units";
import { entryAmounts } from "./entry-amounts";

const usd = (units: bigint) => usdcUnitsToMoney(units);

describe("entryAmounts", () => {
  it("shows the real amount, rounded, even when balances round the other way", () => {
    const a = entryAmounts({ id: "r", units: 397_033n }, usd);
    expect([a.total.amount, a.moved.amount, a.cost.amount]).toEqual([40n, 40n, 0n]);
  });

  it("adds gas to a send, and the breakdown adds up to the total", () => {
    const a = entryAmounts({ id: "s", units: -150_000n, networkCost: 8_000n }, usd);
    expect(a.total.amount).toBe(-16n);
    expect(a.moved.amount).toBe(-15n);
    expect(a.cost.amount).toBe(1n);
  });

  it("charges nothing but gas to a move to your own wallet", () => {
    const a = entryAmounts({ id: "x", units: -10_000n, self: true }, usd);
    expect(a.cost.amount).toBe(0n);
  });
});
