import { describe, expect, it } from "vitest";
import { convert } from "@/lib/money/money";
import { usdcUnitsToCurrency, usdcUnitsToMoney } from "./units";
import { balanceChange, entryAmounts, type AmountEntry } from "./entry-amounts";

const usd = (units: bigint) => usdcUnitsToMoney(units);
const brl = (units: bigint) => usdcUnitsToCurrency(units, 5.64, "BRL");
const brlFromCents = (units: bigint) => convert(usdcUnitsToMoney(units), 5.64, "BRL");

/** A newest-first list with sub-cent amounts, gas and a move to yourself, chained by balance. */
function list(): AmountEntry[] {
  const moves: AmountEntry[] = [
    { units: -150_000n, networkCost: 4_700n },
    { units: 297_013n },
    { units: -10_000n, self: true, networkCost: 1_900n },
    { units: -510_000n, networkCost: 3_300n },
    { units: 397_033n },
    { units: 196_685n, networkCost: 2_100n },
    { units: 500_000n },
  ];
  let balance = 1_204_900n;
  return moves.map((m) => {
    const entry = { ...m, balanceAfter: balance };
    balance -= balanceChange(entry);
    return entry;
  });
}

describe("entryAmounts", () => {
  for (const [name, toDisplay] of [["dollars", usd], ["reais", brl], ["reais via cents", brlFromCents]] as const) {
    it(`adds up row by row and in the breakdown, in ${name}`, () => {
      const entries = list();
      entries.forEach((entry, i) => {
        const a = entryAmounts(entry, toDisplay);
        if (!entry.self) expect(a.moved.amount - a.cost.amount).toBe(a.total.amount);
        const below = entries[i + 1];
        if (below) expect(toDisplay(entry.balanceAfter!).amount - a.total.amount).toBe(toDisplay(below.balanceAfter!).amount);
      });
    });
  }

  it("stays within a cent of the real amount", () => {
    for (const entry of list()) {
      const real = usd(balanceChange(entry)).amount;
      const shown = entryAmounts(entry, usd).total.amount;
      expect(shown - real <= 1n && real - shown <= 1n).toBe(true);
    }
  });

  it("changes the balance only by the gas on a move to yourself", () => {
    const a = entryAmounts({ units: -10_000n, self: true, networkCost: 6_000n }, usd);
    expect([a.total.amount, a.moved.amount, a.cost.amount]).toEqual([-1n, -1n, 1n]);
  });

  it("works without a known balance", () => {
    const a = entryAmounts({ units: 2_500_000n }, usd);
    expect([a.total.amount, a.moved.amount, a.cost.amount]).toEqual([250n, 250n, 0n]);
  });
});
