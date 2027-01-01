"use client";

import { useEffect, useState } from "react";
import type { FeeConfig } from "@p2pdotme/sdk/orders";
import { sdkCurrencyForCountry } from "@/lib/contacts/contacts";
import { getP2pOrders } from "@/lib/send/p2p-orders";

/** One read of p2p.me's small-order fee config for a country; throws when unreadable. */
export async function readP2pFees(country: string): Promise<FeeConfig> {
  const result = await getP2pOrders().getFeeConfig({ currency: sdkCurrencyForCountry(country) });
  if (result.isErr()) throw result.error;
  return result.value;
}

/** p2p.me's small-order fee config for a country; null until read or when unreadable. */
export function useP2pFees(country: string | null | undefined): FeeConfig | null {
  const [fees, setFees] = useState<FeeConfig | null>(null);
  useEffect(() => {
    setFees(null);
    if (!country) return;
    let live = true;
    getP2pOrders()
      .getFeeConfig({ currency: sdkCurrencyForCountry(country) })
      .match(
        (value) => live && setFees(value),
        () => live && setFees(null)
      );
    return () => {
      live = false;
    };
  }, [country]);
  return fees;
}
