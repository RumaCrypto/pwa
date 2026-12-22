"use client";

import { useCallback, useEffect, useState } from "react";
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
}


export interface ActivityProvider {
  list(address: string): Promise<ActivityEntry[]>;
}

/** Used only when no Alchemy key is configured, so the screen still has shape. */
export const mockActivityProvider: ActivityProvider = {
  async list() {
    await new Promise((resolve) => setTimeout(resolve, 150));
    const now = Date.now();

    return [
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
    ];
  },
};

/** Alchemy needs a key; without one the mock keeps the screen usable in development. */
export const defaultActivityProvider: ActivityProvider = process.env.NEXT_PUBLIC_ALCHEMY_API_KEY
  ? alchemyActivityProvider
  : mockActivityProvider;

/** The last list per address, so a screen opened from home shows it at once. */
const lastLists = new Map<string, ActivityEntry[]>();

export function useActivity(
  address: string | undefined,
  provider: ActivityProvider = defaultActivityProvider
) {
  const [entries, setEntries] = useState<ActivityEntry[] | null>(() => (address ? lastLists.get(address) ?? null : null));
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    if (!address) return;
    let active = true;

    provider.list(address).then(
      (result) => {
        lastLists.set(address, result);
        if (active) setEntries(result);
      },
      (failure: Error) => {
        if (!active) return;
        setError(failure);
        setEntries([]);
      }
    );

    return () => {
      active = false;
    };
  }, [address, provider]);

  /** Fetches again without clearing what's shown, so a pull-to-refresh doesn't flash "Loading". */
  const refetch = useCallback(async () => {
    if (!address) return;
    try {
      const result = await provider.list(address);
      lastLists.set(address, result);
      setEntries(result);
      setError(null);
    } catch (failure) {
      setError(failure as Error);
    }
  }, [address, provider]);

  return { entries, error, loading: entries === null, refetch };
}
