import { describe, expect, it } from "vitest";
import { usdcUnitsToCurrency, usdcUnitsToMoney } from "./units";
import { entryAmounts } from "./entry-amounts";

const usd = (units: bigint) => usdcUnitsToMoney(units);
const brl = (units: bigint) => usdcUnitsToCurrency(units, 5.64, "BRL");

describe("entryAmounts", () => {
  it("shows a deposit as what arrived", () => {
    const a = entryAmounts({ units: 397_033n }, usd);
    expect([a.total.amount, a.moved.amount, a.cost.amount]).toEqual([40n, 40n, 0n]);
  });

  it("keeps a send with sub-cent gas at what was sent", () => {
    const a = entryAmounts({ units: -150_000n, networkCost: 2_135n }, usd);
    expect([a.total.amount, a.moved.amount, a.cost.amount]).toEqual([-15n, -15n, 0n]);
  });

  it("adds gas of a cent or more to a send, and the breakdown adds up", () => {
    const a = entryAmounts({ units: -2_834_000n, networkCost: 54_000n }, usd);
    expect([a.total.amount, a.moved.amount, a.cost.amount]).toEqual([-289n, -283n, 6n]);
  });

  it("never shows a negative cost, sent or received, in any currency", () => {
    for (const toDisplay of [usd, brl]) {
      for (const units of [-155_000n, -150_004n, 154_999n, 397_033n, 2_834_000n]) {
        for (const networkCost of [0n, 1n, 4_999n, 5_000n, 54_000n]) {
          const a = entryAmounts({ units, networkCost }, toDisplay);
          expect(a.cost.amount >= 0n).toBe(true);
          expect(a.moved.amount - a.cost.amount).toBe(a.total.amount);
        }
      }
    }
  });

  it("changes the balance only by the gas on a move to yourself", () => {
    const a = entryAmounts({ units: -10_000n, self: true, networkCost: 6_000n }, usd);
    expect([a.total.amount, a.moved.amount, a.cost.amount]).toEqual([-1n, -1n, 1n]);
  });
});
