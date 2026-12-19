"use client";

import { RAMP_FEE, rampFeeOn, rateOnlyFrom } from "@/lib/fees/ramp-fee";
import { useI18n } from "@/lib/i18n/i18n-context";
import { LOCALES } from "@/lib/i18n/languages";
import { WITHDRAW_FEE } from "@/lib/intents/fee";
import { useMoney } from "@/lib/money/money-context";
import { fromMinor } from "@/lib/money/money";

export interface FeeLabels {
  /** Ruma's fee through p2p.me: "0,25%", or "Gratis" when off. */
  ramp: string;
  /** Small amounts: under `under` ("$40") the fee is at most `max` ("$0.10"); `onOne` is the most on $1. Null when off. */
  small: { under: string; max: string; onOne: string } | null;
  /** The cost to another wallet: "Costo de red" (Ruma charges no fee there). */
  wallet: string;
}

/** The live fees as shown to the user. */
export function useFeeLabels(): FeeLabels {
  const { t, language } = useI18n();
  const { format, formatParts } = useMoney();
  const free = t("help.costs.free");
  const percent = `${new Intl.NumberFormat(LOCALES[language], { maximumFractionDigits: 2 }).format(RAMP_FEE.bps / 100)}%`;
  // No Ruma fee on wallet sends: the user pays the chain's gas, and Aurora's fee when it crosses networks.
  const network = t("help.costs.network");
  // USDC has 6 decimals; Money keeps cents.
  const wallet = WITHDRAW_FEE.enabled ? `${format(fromMinor(WITHDRAW_FEE.amount / 10_000n, "USD"))} + ${network.toLowerCase()}` : network;
  if (!RAMP_FEE.enabled) return { ramp: free, small: null, wallet };

  const from = rateOnlyFrom();
  const { symbol, integer } = formatParts(from);
  const small = {
    under: from.amount % 100n === 0n ? `${symbol}${integer}` : format(from),
    max: format(fromMinor(RAMP_FEE.minCents, "USD")),
    onOne: format(rampFeeOn(fromMinor(100n, "USD"))),
  };
  return { ramp: percent, small, wallet };
}
