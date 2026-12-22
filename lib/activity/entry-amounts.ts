import { add, sub, type Money } from "@/lib/money/money";

export interface AmountEntry {
  /** Signed USDC units moved. */
  units: bigint;
  networkCost?: bigint;
  balanceAfter?: bigint;
  /** Sent to the user's own wallet: only the gas leaves the balance. */
  self?: boolean;
}

export interface EntryAmounts {
  /** Signed: what the balance changed by, gas included. */
  total: Money;
  /** Signed: what went to or came from the other side (or moved, to yourself). */
  moved: Money;
  /** What the network charged. */
  cost: Money;
}

/** Signed USDC units the balance changed by. */
export function balanceChange(entry: AmountEntry): bigint {
  const cost = entry.networkCost ?? 0n;
  return entry.self ? -cost : entry.units - cost;
}

/**
 * Amounts as shown, built so everything on screen adds up: the total is the
 * gap between this row's shown balance and the one below, and the breakdown
 * sums to the total. Each stays within a cent of the real amount.
 */
export function entryAmounts(entry: AmountEntry, toDisplay: (units: bigint) => Money): EntryAmounts {
  const change = balanceChange(entry);
  const total =
    entry.balanceAfter === undefined
      ? toDisplay(change)
      : sub(toDisplay(entry.balanceAfter), toDisplay(entry.balanceAfter - change));
  const cost = toDisplay(entry.networkCost ?? 0n);
  return { total, moved: entry.self ? toDisplay(entry.units) : add(total, cost), cost };
}
