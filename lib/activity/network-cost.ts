import type { ActivityEntry } from "./activity";

/**
 * Where USDC paid for gas goes: Pimlico's paymaster, and the account it
 * forwards to (seen on Base in Dec 2026; add any new one here).
 */
export const NETWORK_COST_RECIPIENTS: readonly string[] = [
  "0x888888888888ec68a58ab8094cc1ad20ba3d2402",
  "0x4337ff05c84b9a80ea0a78dbe7b8e102f66d4c08",
];

export function isNetworkCostRecipient(address: string): boolean {
  return NETWORK_COST_RECIPIENTS.includes(address.toLowerCase());
}

const isCost = (e: ActivityEntry) => e.kind === "sent" && isNetworkCostRecipient(e.counterparty);

/**
 * Folds each gas payment into the move it paid for (same transaction), so one
 * operation is one row, keeping the balance after both. A gas payment alone
 * in its transaction stays a row of its own. `entries` must be newest first.
 */
export function foldNetworkCosts(entries: ActivityEntry[]): ActivityEntry[] {
  const byHash = new Map<string, ActivityEntry[]>();
  for (const e of entries) if (e.hash) byHash.set(e.hash, [...(byHash.get(e.hash) ?? []), e]);

  const result: ActivityEntry[] = [];
  for (const e of entries) {
    const group = e.hash ? byHash.get(e.hash)! : [e];
    const main = group.find((x) => !isCost(x));
    const costs = group.filter(isCost);
    if (!main || costs.length === 0) {
      result.push(e);
      continue;
    }
    // The group is kept once, at its newest position, as its main move.
    if (e !== group[0]) continue;
    result.push({
      ...main,
      networkCost: costs.reduce((sum, c) => sum + (c.units ?? 0n), 0n) * -1n,
      balanceAfter: group[0].balanceAfter,
    });
  }
  return result;
}
