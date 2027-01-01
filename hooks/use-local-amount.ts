"use client";

import { useI18n } from "@/lib/i18n/i18n-context";
import { approxLocal } from "@/lib/links/local-amount";
import { useMoney } from "@/lib/money/money-context";
import { useRate } from "@/lib/money/rates";

/** USDC units in the currency this person uses, approximately. Null without a rate. */
export function useLocalAmount(units: bigint): string | null {
  const { language } = useI18n();
  const { displayCurrency } = useMoney();
  const { rate } = useRate("USD", displayCurrency);
  return approxLocal(units, rate, displayCurrency, language);
}
