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
