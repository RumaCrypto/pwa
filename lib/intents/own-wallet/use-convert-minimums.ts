"use client";

import { useEffect, useState } from "react";
import { usePrivy } from "@privy-io/react-auth";
import { parseUnits, type Address } from "viem";

import { requestWithdrawEstimate } from "../api";
import { isAmountRefused } from "../error-text";
import type { IntentsToken } from "../networks";
import { estimateConversionGasUsd, listedToken, minConvertUsd, type GasPrices } from "./balances";
import type { OwnWalletNetwork, OwnWalletToken } from "./config";
import { findConvertMinimum, minimumToSend } from "./convert-minimum";
import { buildConversionQuoteRequest } from "./quote";

const TTL_MS = 5 * 60_000;
const FAILED_TTL_MS = 60_000;

/** Shared app-wide: each search spends a few of the user's 30 dry quotes a minute. */
const cache = new Map<string, { expires: number; minimum: Promise<number | null> }>();

function cached(key: string, find: () => Promise<number | null>): Promise<number | null> {
  const kept = cache.get(key);
  if (kept && Date.now() < kept.expires) return kept.minimum;
  const entry = {
    expires: Date.now() + TTL_MS,
    minimum: find().catch((err) => {
      console.error(`Failed to find the conversion minimum of ${key}`, err);
      entry.expires = Date.now() + FAILED_TTL_MS;
      return null;
    }),
  };
  cache.set(key, entry);
  return entry.minimum;
}

/**
 * What to send of each token for it to convert today; null while it is asked.
 * A token whose minimum can't be told is left out. `ready` false waits (gas prices not read yet).
 */
export function useConvertMinimums(
  network: OwnWalletNetwork,
  accepted: readonly OwnWalletToken[],
  { owner, tokens, gasPrices, ready }: { owner: Address | undefined; tokens: readonly IntentsToken[] | null; gasPrices: GasPrices; ready: boolean },
): { symbol: string; amount: number }[] | null {
  const { getAccessToken } = usePrivy();
  const [minimums, setMinimums] = useState<{ symbol: string; amount: number }[] | null>(null);
  const gasPrice = gasPrices[network];
  // By symbols: the caller filters a new array on every render.
  const symbols = accepted.map((token) => token.symbol).join();

  useEffect(() => {
    if (!ready || !owner || !tokens || !symbols) return;
    let cancelled = false;
    const gasCostUsd = estimateConversionGasUsd(network, { gasPrice, tokens });
    Promise.all(
      accepted.map(async (token) => {
        const listed = listedToken(network, token, tokens);
        if (!listed?.price) return null;
        const converts = async (usd: number) => {
          const amount = parseUnits((usd / listed.price).toFixed(token.decimals), token.decimals);
          const request = buildConversionQuoteRequest({ assetId: listed.assetId, amount, owner, dry: true, now: new Date() });
          try {
            await requestWithdrawEstimate(request, await getAccessToken());
            return true;
          } catch (err) {
            if (isAmountRefused(err)) return false;
            throw err;
          }
        };
        const floorUsd = minConvertUsd(gasCostUsd, token.address !== null && !token.gasToken);
        const usd = await cached(`${network}:${token.symbol}`, () => findConvertMinimum(floorUsd, converts));
        return usd === null ? null : { symbol: token.symbol, amount: minimumToSend(usd, listed.price, network, token) };
      }),
    ).then((found) => !cancelled && setMinimums(found.filter((m) => m !== null)));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `accepted` is followed through `symbols`
  }, [network, symbols, owner, tokens, gasPrice, ready, getAccessToken]);

  return minimums;
}
