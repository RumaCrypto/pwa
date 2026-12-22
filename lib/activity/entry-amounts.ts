import { add, sub, type Money } from "@/lib/money/money";

export interface EntryAmounts {
  /** Signed: what the balance changed by, gas included. */
  total: Money;
  /** Signed: what went to or came from the other side. */
  moved: Money;
  /** What the network charged; zero when nothing. */
  cost: Money;
}

/**
 * Amounts as shown, built so they always add up on screen: the total is the
 * gap between two shown balances, and moved + cost is exactly the total.
 * Rounding each one on its own could leave them a cent apart.
 */
export function entryAmounts(
  entry: { units: bigint; networkCost?: bigint; balanceAfter?: bigint },
  toDisplay: (units: bigint) => Money,
): EntryAmounts {
  const costUnits = entry.networkCost ?? 0n;
  const totalUnits = entry.units - costUnits;
  const total =
    entry.balanceAfter === undefined
      ? toDisplay(totalUnits)
      : sub(toDisplay(entry.balanceAfter), toDisplay(entry.balanceAfter - totalUnits));
  const cost = toDisplay(costUnits);
  return { total, moved: add(total, cost), cost };
}
