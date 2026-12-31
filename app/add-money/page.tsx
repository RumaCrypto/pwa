"use client";

import { Screen } from "@/components/ui/screen";
import { OptionCard } from "@/components/ui/option-card";
import { PriceBadge } from "@/components/price/price-badge";
import { BankOption } from "@/components/cashflow/bank-option";
import { TopUpNotice } from "@/components/links/top-up-notice";
import { typography } from "@/constants/typography";

import { useI18n } from "@/lib/i18n/i18n-context";
import { FLAGS } from "@/lib/flags";
import { ADD_METHODS, enabledMethods, isAdvanced } from "@/lib/cashflow/methods";

export default function AddMoneyScreen() {
  const { t } = useI18n();
  const methods = enabledMethods(ADD_METHODS);

  return (
    <Screen
      title={t("cashflow.add.title")}
      backLabel={t("common.back")}
    >
      <h2 style={typography.display3} className="mb-6">
        {t("cashflow.add.question")}
      </h2>

      <TopUpNotice />

      <PriceBadge side="buy" href="/add-money/price" className="mb-6" />

      <div className="flex flex-col gap-3">
        {methods.map((option) =>
          option === "bank" ? (
            <BankOption key={option} />
          ) : (
            <OptionCard
              key={option}
              title={t(`cashflow.add.${option}` as "cashflow.add.bank")}
              description={t(`cashflow.add.${option}Hint` as "cashflow.add.bankHint")}
              tag={isAdvanced(option) ? t("cashflow.advanced") : undefined}
              href={`/add-money/${option}`}
            />
          )
        )}
        {FLAGS.requestLinks && <OptionCard title={t("links.entry")} description={t("links.entryHint")} href="/receive" />}
        <OptionCard title={t("receive.entry")} description={t("receive.entryHint")} href="/qr" />
      </div>
    </Screen>
  );
}
