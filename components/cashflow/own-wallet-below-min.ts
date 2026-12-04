"use client";

import { useCallback } from "react";
import { useI18n } from "@/lib/i18n/i18n-context";
import { findNetwork } from "@/lib/intents/networks";
import type { OwnWalletNetwork } from "@/lib/intents/own-wallet/config";

/** One "below the minimum" explanation for every screen: safe, adds up, and the minimum when known. */
export function useBelowMinText(): (network: OwnWalletNetwork, symbol: string, minUsd: number | null) => string {
  const { t } = useI18n();
  return useCallback(
    (network: OwnWalletNetwork, symbol: string, minUsd: number | null) => {
      const params = { network: findNetwork(network).name, symbol };
      const parts = [t("intents.own.belowMin.body", params)];
      // Ethereum's minimum follows the gas price; the L2s' is a fixed USD 1.
      if (network === "eth") {
        if (minUsd !== null) parts.push(t("intents.own.belowMin.from", { min: String(Math.ceil(minUsd)) }));
        parts.push(t("intents.own.belowMin.waitCost", params));
      } else if (minUsd !== null) {
        parts.push(t("intents.own.belowMin.minFixed", { min: String(Math.ceil(minUsd)) }));
      }
      return parts.join(" ");
    },
    [t],
  );
}
