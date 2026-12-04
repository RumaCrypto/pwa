"use client";

import { useCallback, useEffect, useState } from "react";
import type { Address } from "viem";

import { ownWalletClient } from "@/lib/viem";
import { readOwnWalletBalances, type GasPrices, type OwnWalletBalance } from "./balances";
import { OWN_WALLET_NETWORKS } from "./config";

export const POLL_MS = 5000;
const NO_GAS_PRICES: GasPrices = {};

/** Reads every network on mount, and every POLL_MS while `poll` is true. Ethereum's gas price comes along. */
export function useOwnWalletBalances(
  owner: Address | undefined,
  opts: { poll: boolean },
): { balances: OwnWalletBalance[] | null; gasPrices: GasPrices; refresh: () => void } {
  // Keyed by owner so a previous wallet's balances never show under a new one.
  const [state, setState] = useState<{ owner: Address | undefined; balances: OwnWalletBalance[] | null; gasPrices: GasPrices }>({
    owner: undefined,
    balances: null,
    gasPrices: NO_GAS_PRICES,
  });
  const [nonce, setNonce] = useState(0);
  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    if (!owner) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Last good read per network, so a failing poll keeps that network's balances.
    const last = new Map<string, OwnWalletBalance[]>();
    // Ethereum's minimum follows its gas price; the last good read is kept.
    const gasPrices: GasPrices = {};

    async function tick() {
      // One network failing must not hide the others' balances.
      const [results, ethGasPrice] = await Promise.all([
        Promise.all(
          OWN_WALLET_NETWORKS.map((network) =>
            readOwnWalletBalances(ownWalletClient(network), network, owner!).catch((err) => {
              console.error(`Failed to read ${network} balances`, err);
              return null;
            }),
          ),
        ),
        ownWalletClient("eth")
          .getGasPrice()
          .catch((err) => {
            console.error("Failed to read the Ethereum gas price", err);
            return null;
          }),
      ]);
      if (stopped) return;
      results.forEach((r, i) => {
        if (r) last.set(OWN_WALLET_NETWORKS[i], r);
      });
      gasPrices.eth = ethGasPrice ?? gasPrices.eth ?? null;
      if (last.size > 0) setState({ owner, balances: [...last.values()].flat(), gasPrices: { ...gasPrices } });
      if (opts.poll) timer = setTimeout(tick, POLL_MS);
    }

    tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [owner, opts.poll, nonce]);

  const current = state.owner === owner;
  return { balances: current ? state.balances : null, gasPrices: current ? state.gasPrices : NO_GAS_PRICES, refresh };
}
