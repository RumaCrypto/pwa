import { sub, type Money } from "@/lib/money/money";

export interface AmountEntry {
  id: string;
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
  /** Signed: what went to or came from the other side. */
  moved: Money;
  /** What the network charged; zero when it rounds to nothing. */
  cost: Money;
}

/**
 * Amounts as shown. The total and what moved are each the real amount
 * rounded; the cost is the gap between them, so the breakdown adds up.
 */
export function entryAmounts(entry: AmountEntry, toDisplay: (units: bigint) => Money): EntryAmounts {
  const cost = entry.self ? 0n : (entry.networkCost ?? 0n);
  const moved = toDisplay(entry.units);
  const total = toDisplay(entry.units - cost);
  return { total, moved, cost: sub(moved, total) };
}
