"use client";

import { useCallback, useEffect, useState } from "react";
import type { Address } from "viem";

import { ownWalletClient } from "@/lib/viem";
import { readOwnWalletBalances, type OwnWalletBalance } from "./balances";
import { OWN_WALLET_NETWORKS } from "./config";

export const POLL_MS = 5000;

/** Reads both networks on mount, and every POLL_MS while `poll` is true. */
export function useOwnWalletBalances(
  owner: Address | undefined,
  opts: { poll: boolean },
): { balances: OwnWalletBalance[] | null; refresh: () => void } {
  // Keyed by owner so a previous wallet's balances never show under a new one.
  const [state, setState] = useState<{ owner: Address | undefined; balances: OwnWalletBalance[] | null }>({
    owner: undefined,
    balances: null,
  });
  const [nonce, setNonce] = useState(0);
  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    if (!owner) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function tick() {
      // One network failing must not hide the other's balances.
      const results = await Promise.all(
        OWN_WALLET_NETWORKS.map((network) =>
          readOwnWalletBalances(ownWalletClient(network), network, owner!).catch((err) => {
            console.error(`Failed to read ${network} balances`, err);
            return null;
          }),
        ),
      );
      if (stopped) return;
      const ok = results.filter((r): r is OwnWalletBalance[] => r !== null);
      if (ok.length > 0) setState({ owner, balances: ok.flat() });
      if (opts.poll) timer = setTimeout(tick, POLL_MS);
    }

    tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [owner, opts.poll, nonce]);

  return { balances: state.owner === owner ? state.balances : null, refresh };
}
