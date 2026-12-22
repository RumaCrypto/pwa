/** How often the home screen reads the balance while it is visible. */
export const BALANCE_POLL_MS = 15_000;

/**
 * The activity list is fetched again only when it can be out of date: the
 * balance moved, or it disagrees with the list's newest balance (the list
 * trails the chain by a few blocks). Otherwise polling costs one balance read.
 */
export function shouldRefetchActivity({
  previous,
  current,
  listBalance,
}: {
  previous: bigint | null;
  current: bigint | null;
  /** The newest entry's balance; undefined when the list has none to compare. */
  listBalance: bigint | undefined;
}): boolean {
  if (current === null) return false;
  if (previous !== null && previous !== current) return true;
  return listBalance !== undefined && listBalance !== current;
}
