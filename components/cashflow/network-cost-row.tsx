"use client";

import { DetailRow } from "@/components/ui/detail-row";
import { operatingCostsSummary, type NetworkCost } from "@/lib/gas/operating-costs";
import { useI18n } from "@/lib/i18n/i18n-context";
import { useMoney } from "@/lib/money/money-context";
import { useRate } from "@/lib/money/rates";

/** "Costo de red" on a done screen, in the user's local currency; `inDollars` where the amounts are in dollars; `prefix` turns "$" into "US$". */
export function NetworkCostRow({ cost, inDollars = false, prefix = "" }: { cost: NetworkCost; inDollars?: boolean; prefix?: string }) {
  const { t } = useI18n();
  const { format, displayCurrency } = useMoney();
  const { rate, error } = useRate("USD", displayCurrency);

  let value: string;
  if (cost.kind !== "paid") {
    value = t(cost.kind === "free" ? "operatingCosts.free" : "operatingCosts.included");
  } else {
    // Without a rate, USD rather than a guessed local figure.
    const display = inDollars ? { kind: "usdc" as const } : rate !== null ? { kind: "local" as const, currency: displayCurrency, rate } : error ? { kind: "usdc" as const } : null;
    const summary = display ? operatingCostsSummary(null, cost, display) : null;
    value = summary?.network ? `${summary.networkBelowMinimum ? "< " : ""}${prefix}${format(summary.network)}` : "…";
  }
  return <DetailRow label={t("operatingCosts.network")} value={value} />;
}
