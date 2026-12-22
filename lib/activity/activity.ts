"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { fromNumber, type Money } from "@/lib/money/money";
import { alchemyActivityProvider } from "./alchemy";

export type ActivityKind = "sent" | "received" | "paid";
export type ActivityStatus = "delivered" | "pending" | "failed";

export interface ActivityEntry {
  id: string;
  kind: ActivityKind;
  /** Contact name, or merchant name for a QR payment. */
  counterparty: string;
  /** Signed: negative when money left the account. */
  amount: Money;
  status: ActivityStatus;
  occurredAt: Date;
  /** The on-chain transaction; absent in the mock. */
  hash?: string;
  /** USDC units (6 decimals) right after this move; absent when it can't be known for sure. */
  balanceAfter?: bigint;
  /** Signed USDC units moved; absent in the mock. */
  units?: bigint;
  /** USDC units paid for gas in the same transaction. */
  networkCost?: bigint;
  /** Sent to the user's own wallet. */
  self?: boolean;
}

/** Rows shown at first and added by each "load more". */
export const ACTIVITY_PAGE = 10;

/** Hands out rows newest first, loading only what it needs. */
export interface ActivityPager {
  next(count: number): Promise<ActivityEntry[]>;
  hasMore(): boolean;
}

export interface ActivityProvider {
  feed(address: string): Promise<ActivityPager>;
}

/** A pager over a list already in memory. */
export function listPager(entries: ActivityEntry[]): ActivityPager {
  let shown = 0;
  return {
    async next(count) {
      const page = entries.slice(shown, shown + count);
      shown += page.length;
      return page;
    },
    hasMore: () => shown < entries.length,
  };
}

/** Used only when no Alchemy key is configured, so the screen still has shape. */
export const mockActivityProvider: ActivityProvider = {
  async feed() {
    await new Promise((resolve) => setTimeout(resolve, 150));
    const now = Date.now();

    return listPager([
      {
        id: "RM-719049",
        kind: "sent",
        counterparty: "Rosa",
        amount: fromNumber(-200, "USD"),
        status: "delivered",
        occurredAt: new Date(now - 20 * 3_600_000),
      },
      {
        id: "RM-718912",
        kind: "paid",
        counterparty: "Tienda Don Beto",
        amount: fromNumber(-20, "USD"),
        status: "delivered",
        occurredAt: new Date(now - 30 * 3_600_000),
      },
      {
        id: "RM-718340",
        kind: "received",
        counterparty: "Juan Carlos",
        amount: fromNumber(150, "USD"),
        status: "delivered",
        occurredAt: new Date(now - 76 * 3_600_000),
      },
    ]);
  },
};

/** Alchemy needs a key; without one the mock keeps the screen usable in development. */
export const defaultActivityProvider: ActivityProvider = process.env.NEXT_PUBLIC_ALCHEMY_API_KEY
  ? alchemyActivityProvider
  : mockActivityProvider;

/** The last rows shown per address, so a screen opened from home shows them at once. */
const lastLists = new Map<string, ActivityEntry[]>();

export function useActivity(
  address: string | undefined,
  provider: ActivityProvider = defaultActivityProvider
) {
  const [entries, setEntries] = useState<ActivityEntry[] | null>(() => (address ? lastLists.get(address) ?? null : null));
  const [error, setError] = useState<Error | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const pager = useRef<ActivityPager | null>(null);
  // Bumped by every fresh load, so a slower earlier one can't overwrite it.
  const generation = useRef(0);
  const shown = useRef(0);

  /** Starts over from the newest, showing at least as many rows as before. */
  const reload = useCallback(async () => {
    if (!address) return;
    const run = ++generation.current;
    const count = Math.max(ACTIVITY_PAGE, shown.current, lastLists.get(address)?.length ?? 0);
    const fresh = await provider.feed(address);
    const rows = await fresh.next(count);
    if (run !== generation.current) return;
    pager.current = fresh;
    shown.current = rows.length;
    lastLists.set(address, rows);
    setEntries(rows);
    setHasMore(fresh.hasMore());
    setError(null);
  }, [address, provider]);

  useEffect(() => {
    if (!address) return;
    reload().catch((failure: Error) => {
      setError(failure);
      setEntries((current) => current ?? []);
    });
  }, [address, reload]);

  /** Fetches again without clearing what's shown, so a pull-to-refresh doesn't flash "Loading". */
  const refetch = useCallback(async () => {
    try {
      await reload();
    } catch (failure) {
      setError(failure as Error);
    }
  }, [reload]);

  const loadMore = useCallback(async () => {
    const current = pager.current;
    if (!address || !current || !current.hasMore()) return;
    const run = generation.current;
    setLoadingMore(true);
    try {
      const rows = await current.next(ACTIVITY_PAGE);
      if (run !== generation.current) return;
      setEntries((previous) => {
        const next = [...(previous ?? []), ...rows];
        shown.current = next.length;
        lastLists.set(address, next);
        return next;
      });
      setHasMore(current.hasMore());
    } catch (failure) {
      setError(failure as Error);
    } finally {
      setLoadingMore(false);
    }
  }, [address]);

  return { entries, error, loading: entries === null, refetch, hasMore, loadingMore, loadMore };
}
