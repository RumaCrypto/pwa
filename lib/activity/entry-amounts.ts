import type { Money } from "@/lib/money/money";

export interface AmountEntry {
  /** Signed USDC units moved. */
  units: bigint;
  networkCost?: bigint;
  /** Sent to the user's own wallet: only the gas leaves the balance. */
  self?: boolean;
}

export interface EntryAmounts {
  /** Signed: what the balance changed by, gas included, rounded once. */
  total: Money;
  /** Signed: what went to or came from the other side (or moved, to yourself). */
  moved: Money;
  /** What the network charged; zero when under the smallest coin. */
  cost: Money;
}

/** Signed USDC units the balance changed by. */
export function balanceChange(entry: AmountEntry): bigint {
  const cost = entry.networkCost ?? 0n;
  return entry.self ? -cost : entry.units - cost;
}

/**
 * Amounts as shown: the total and what moved are each the real amount
 * rounded, and the cost is the gap between them, so the breakdown adds up.
 * Rounding is monotonic, so that gap is never negative and is within a cent
 * of the real cost.
 */
export function entryAmounts(entry: AmountEntry, toDisplay: (units: bigint) => Money): EntryAmounts {
  const moved = toDisplay(entry.units);
  const total = toDisplay(balanceChange(entry));
  // Nothing moves your balance on a move to yourself but the cost.
  if (entry.self) return { total, moved, cost: { ...total, amount: -total.amount } };
  return { total, moved, cost: { ...total, amount: moved.amount - total.amount } };
}
