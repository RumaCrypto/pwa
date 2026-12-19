"use client";

import { typography } from "@/constants/typography";
import { useFeeLabels } from "@/lib/fees/use-fee-labels";
import { useI18n } from "@/lib/i18n/i18n-context";
import { useMoney } from "@/lib/money/money-context";
import type { sendCosts } from "@/lib/withdraw/amount";

/** A sale's or payment's costs, itemized, ending in what leaves the balance. */
export function CostBreakdown({ costs, className }: { costs: ReturnType<typeof sendCosts>; className?: string }) {
  const { t } = useI18n();
  const { format } = useMoney();
  const { ramp, rampCap } = useFeeLabels();
  const feeLabel = {
    rate: t("costs.fee", { percent: ramp }),
    minimum: t("costs.feeMin"),
    cap: t("costs.feeCap", { percent: rampCap }),
  }[costs.feeRule];
  return (
    <dl style={typography.body4} className={`space-y-1.5 ${className ?? ""}`}>
      <CostRow label={feeLabel} value={format(costs.fee)} />
      {costs.orderFee.amount > 0n && <CostRow label={t("costs.orderFee")} value={format(costs.orderFee)} />}
      <CostRow label={t("costs.network")} value={t("costs.upTo", { amount: format(costs.network) })} />
      <CostRow label={t("costs.total")} value={format(costs.total)} strong />
    </dl>
  );
}

function CostRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className={strong ? "text-text" : "text-text-tertiary"}>{label}</dt>
      <dd className={strong ? "font-semibold text-text" : "text-text-secondary"}>{value}</dd>
    </div>
  );
}
