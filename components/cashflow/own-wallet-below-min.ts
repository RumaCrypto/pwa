"use client";

import { useCallback } from "react";
import { useI18n } from "@/lib/i18n/i18n-context";
import { formatMinUsd } from "@/lib/intents/own-wallet/balances";
import type { OwnWalletNetwork } from "@/lib/intents/own-wallet/config";

/** One line for every screen: under the minimum, today's minimum when known, and that more adds up. */
export function useBelowMinText(): (network: OwnWalletNetwork, symbol: string, minUsd: number | null) => string {
  const { t, language } = useI18n();
  return useCallback(
    (_network: OwnWalletNetwork, symbol: string, minUsd: number | null) => {
      return minUsd === null ? t("intents.own.belowMin.body", { symbol }) : t("intents.own.belowMin.from", { symbol, min: formatMinUsd(minUsd, language) });
    },
    [t, language],
  );
}
