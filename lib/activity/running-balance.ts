/** Where a transfer sits on chain; later block, then later log, is newer. */
export interface ChainPosition {
  block: bigint;
  logIndex: number;
}

export interface BalanceMove extends ChainPosition {
  /** Signed USDC units (6 decimals): negative when money left. */
  units: bigint;
}

export function compareNewestFirst(a: ChainPosition, b: ChainPosition): number {
  if (a.block !== b.block) return a.block > b.block ? -1 : 1;
  return b.logIndex - a.logIndex;
}

/**
 * The balance right after each move, walking back from `balance` (the
 * balance at the newest move's block or later). Moves older than
 * `reliableFrom` get none: a capped list may be missing transfers there.
 * A negative result means something is missing, so it and older get none too.
 */
export function balancesAfter<T extends BalanceMove>(
  moves: T[],
  balance: bigint,
  reliableFrom: ChainPosition | null = null,
): (T & { balanceAfter?: bigint })[] {
  let running: bigint | null = balance;
  return [...moves].sort(compareNewestFirst).map((move) => {
    if (running === null || running < 0n || (reliableFrom && compareNewestFirst(move, reliableFrom) > 0)) {
      running = null;
      return { ...move };
    }
    const after: bigint = running;
    running -= move.units;
    return { ...move, balanceAfter: after };
  });
}

/**
 * The oldest position every list still covers in full. A list that came
 * back at its cap may have older transfers it left out.
 */
export function reliableFromOf(lists: { positions: ChainPosition[]; capped: boolean }[]): ChainPosition | null {
  let limit: ChainPosition | null = null;
  for (const { positions, capped } of lists) {
    if (!capped || positions.length === 0) continue;
    const oldest = [...positions].sort(compareNewestFirst).at(-1)!;
    if (!limit || compareNewestFirst(oldest, limit) < 0) limit = oldest;
  }
  return limit;
}
