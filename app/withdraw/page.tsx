"use client";

import { usePrivy } from "@privy-io/react-auth";

import { Screen } from "@/components/ui/screen";
import { OptionCard } from "@/components/ui/option-card";
import { DetailRow } from "@/components/ui/detail-row";
import { PriceBadge } from "@/components/price/price-badge";
import { typography } from "@/constants/typography";

import { useI18n } from "@/lib/i18n/i18n-context";
import { useUsdcBalance } from "@/hooks/use-usdc-balance";
import { useConverted, useMoney } from "@/lib/money/money-context";
import { fromDecimalString, fromMinor } from "@/lib/money/money";
import { OUT_METHODS, enabledMethods, isAdvanced } from "@/lib/cashflow/methods";
import { useFeeLabels } from "@/lib/fees/use-fee-labels";

export default function WithdrawScreen() {
  const { t } = useI18n();
  const { format } = useMoney();
  const methods = enabledMethods(OUT_METHODS);
  const fees = useFeeLabels();

  const { user } = usePrivy();
  const { balance } = useUsdcBalance(user?.wallet?.address);
  const usdBalance = balance ? fromDecimalString(balance, "USD") : fromMinor(0n, "USD");
  const { money: displayBalance } = useConverted(usdBalance);

  return (
    <Screen
      title={t("cashflow.out.title")}
      backLabel={t("common.back")}
    >
      <h2 style={typography.display3} className="mb-6">
        {t("cashflow.out.question")}
      </h2>

      <PriceBadge side="sell" href="/withdraw/price" className="mb-6" />

      <div className="flex flex-col gap-3">
        {methods.map((option) => (
          <OptionCard
            key={option}
            title={t(`cashflow.out.${option}` as "cashflow.out.bank")}
            description={t(`cashflow.out.${option}Hint` as "cashflow.out.bankHint")}
            tag={isAdvanced(option) ? t("cashflow.advanced") : undefined}
            href={`/withdraw/${option}`}
          />
        ))}
      </div>

      <div className="mt-6 border-t border-border-light pt-2">
        <DetailRow label={t("cashflow.available")} value={format(displayBalance ?? usdBalance)} />
        <DetailRow
          label={t("cashflow.costBank")}
          value={
            <>
              {fees.ramp}
              {fees.small && (
                <span style={typography.body4} className="block text-text-secondary">
                  {t("cashflow.costBankSmall", fees.small)}
                </span>
              )}
            </>
          }
        />
        <DetailRow label={t("cashflow.costWallet")} value={fees.wallet} />
        <DetailRow label={t("cashflow.arrives")} value={t("cashflow.arrivesToday")} />
      </div>
    </Screen>
  );
}
