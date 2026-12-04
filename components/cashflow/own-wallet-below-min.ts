"use client";

import { useCallback } from "react";
import { useI18n } from "@/lib/i18n/i18n-context";
import { findNetwork } from "@/lib/intents/networks";
import { formatMinUsd } from "@/lib/intents/own-wallet/balances";
import type { OwnWalletNetwork } from "@/lib/intents/own-wallet/config";

/** One "below the minimum" explanation for every screen: safe, adds up, and today's minimum when known. */
export function useBelowMinText(): (network: OwnWalletNetwork, symbol: string, minUsd: number | null) => string {
  const { t, language } = useI18n();
  return useCallback(
    (network: OwnWalletNetwork, symbol: string, minUsd: number | null) => {
      const params = { network: findNetwork(network).name, symbol };
      const parts = [t("intents.own.belowMin.body", params)];
      if (minUsd !== null) parts.push(t("intents.own.belowMin.from", { min: formatMinUsd(minUsd, language) }));
      parts.push(t("intents.own.belowMin.waitCost", params));
      return parts.join(" ");
    },
    [t, language],
  );
}
