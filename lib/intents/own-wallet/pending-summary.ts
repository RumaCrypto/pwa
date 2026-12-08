/** What home shows for several pending balances: one row, its networks and how many can convert now. */
export type PendingSummary<N extends string = string> = { count: number; networks: N[]; ready: number };

/** Null for zero or one balance, which home lists on its own. */
export function pendingSummary<N extends string>(items: readonly { balance: { network: N }; status: { kind: string } }[]): PendingSummary<N> | null {
  if (items.length < 2) return null;
  return {
    count: items.length,
    networks: [...new Set(items.map(({ balance }) => balance.network))],
    ready: items.filter(({ status }) => status.kind === "convertible").length,
  };
}
