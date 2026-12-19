"use client";

import { useI18n } from "@/lib/i18n/i18n-context";
import type { Money } from "@/lib/money/money";

/** Says Ruma's fee is only charged on completion; nothing without a fee. */
export function FeeNote({ fee }: { fee: Money }) {
  const { t } = useI18n();
  return fee.amount > 0n ? <p className="mt-2">{t("costs.feeOnCompletion")}</p> : null;
}
