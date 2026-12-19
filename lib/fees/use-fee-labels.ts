"use client";

import { MIN_FEE_CAP_BPS, RAMP_FEE } from "@/lib/fees/ramp-fee";
import { useI18n } from "@/lib/i18n/i18n-context";
import { LOCALES } from "@/lib/i18n/languages";
import { WITHDRAW_FEE } from "@/lib/intents/fee";
import { useMoney } from "@/lib/money/money-context";
import { fromMinor } from "@/lib/money/money";

export interface FeeLabels {
  /** Ruma's fee through p2p.me: "0,25%", or "Gratis" when off. */
  ramp: string;
  /** Its minimum, "$0,10"; null when off. */
  rampMin: string | null;
  /** The most that minimum can take of the amount: "2%". */
  rampCap: string;
  /** The cost to another wallet: "Costo de red" (Ruma charges no fee there). */
  wallet: string;
}

/** The live fees as shown to the user. */
export function useFeeLabels(): FeeLabels {
  const { t, language } = useI18n();
  const { format } = useMoney();
  const free = t("help.costs.free");
  const asPercent = (bps: number) => `${new Intl.NumberFormat(LOCALES[language], { maximumFractionDigits: 2 }).format(bps / 100)}%`;
  const percent = asPercent(RAMP_FEE.bps);
  const rampCap = asPercent(Number(MIN_FEE_CAP_BPS));
  // No Ruma fee on wallet sends: the user pays the chain's gas, and Aurora's fee when it crosses networks.
  const network = t("help.costs.network");
  // USDC has 6 decimals; Money keeps cents.
  const wallet = WITHDRAW_FEE.enabled ? `${format(fromMinor(WITHDRAW_FEE.amount / 10_000n, "USD"))} + ${network.toLowerCase()}` : network;
  if (!RAMP_FEE.enabled) return { ramp: free, rampMin: null, rampCap, wallet };
  return { ramp: percent, rampMin: format(fromMinor(RAMP_FEE.minCents, "USD")), rampCap, wallet };
}
