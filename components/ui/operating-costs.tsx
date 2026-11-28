"use client";

import { Card } from "@/components/ui/card";
import { DetailRow } from "@/components/ui/detail-row";
import { typography } from "@/constants/typography";
import { operatingCostsSummary, type CostDisplay, type NetworkCost } from "@/lib/gas/operating-costs";
import { useI18n } from "@/lib/i18n/i18n-context";
import { fromNumber, type Money } from "@/lib/money/money";
import { useMoney } from "@/lib/money/money-context";

/**
 * "Costos operativos" on a transaction's done screen: the service fee, the
 * network cost (free, paid, or included) and their total, in the local
 * currency at the order's rate or, on the advanced wallet flows, in USDC.
 * Never shown before the user confirms.
 */
export function OperatingCosts({
  serviceFee,
  network,
  display,
}: {
  serviceFee: Money | null;
  network: NetworkCost;
  display: CostDisplay;
}) {
  const { t } = useI18n();
  const { format } = useMoney();
  const summary = operatingCostsSummary(serviceFee, network, display);

  const networkValue = summary.network ? format(summary.network) : t(network.kind === "free" ? "operatingCosts.free" : "operatingCosts.included");
  const networkNote = t(`operatingCosts.note.${network.kind}`);

  return (
    <>
      <p style={typography.body5} className="mx-1 mt-6 mb-2 text-text-secondary">
        {t("operatingCosts.title")}
      </p>
      <Card className="px-5 py-3">
        {summary.fee && <DetailRow label={t("operatingCosts.serviceFee")} value={format(summary.fee)} />}
        <DetailRow
          label={t("operatingCosts.network")}
          value={
            <span className="flex flex-col items-end">
              <span>{networkValue}</span>
              <span style={typography.body5} className="font-normal text-text-secondary">
                {networkNote}
              </span>
            </span>
          }
        />
        <div className="my-1 border-t border-border-light" />
        <DetailRow label={t("operatingCosts.total")} value={format(summary.total)} />
      </Card>
      {display.kind === "local" && (
        <p style={typography.body5} className="mt-3 text-center text-text-secondary">
          {t("operatingCosts.rate", { rate: format(fromNumber(display.rate, display.currency)) })}
        </p>
      )}
    </>
  );
}
