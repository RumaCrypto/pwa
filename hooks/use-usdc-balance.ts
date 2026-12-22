"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { formatUnits, isAddress, type Address } from "viem";
import { baseClient } from "@/lib/viem";
import { USDC_ADDRESS_BASE, USDC_DECIMALS, erc20BalanceOfAbi } from "@/lib/usdc";

export function useUsdcBalance(address: string | undefined) {
  const [units, setUnits] = useState<bigint | null>(null);
  const [loading, setLoading] = useState(false);
  // Separate from loading: a failed read must not look like a zero balance.
  const [error, setError] = useState(false);
  const loaded = useRef(false);

  /** Resolves to the balance in USDC units, or null when the read failed. */
  const refetch = useCallback(async (): Promise<bigint | null> => {
    if (!address || !isAddress(address)) return null;

    // Only the first read shows as loading, so background refreshes don't flash.
    if (!loaded.current) setLoading(true);
    try {
      const raw = await baseClient.readContract({
        address: USDC_ADDRESS_BASE,
        abi: erc20BalanceOfAbi,
        functionName: "balanceOf",
        args: [address as Address],
      });
      loaded.current = true;
      setUnits(raw);
      setError(false);
      return raw;
    } catch (err) {
      setError(true);
      console.error("Failed to fetch USDC balance on Base", err);
      return null;
    } finally {
      setLoading(false);
    }
  }, [address]);

  useEffect(() => {
    // A new address starts over, loading state included.
    loaded.current = false;
    refetch();
  }, [refetch]);

  const balance = units === null ? null : formatUnits(units, USDC_DECIMALS);
  return { balance, units, loading, error, refetch };
}
