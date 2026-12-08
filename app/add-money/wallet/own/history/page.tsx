"use client";

import { notFound } from "next/navigation";

import { Screen } from "@/components/ui/screen";
import { OwnWalletHistory } from "@/components/cashflow/own-wallet-history";

import { FLAGS } from "@/lib/flags";
import { useI18n } from "@/lib/i18n/i18n-context";

export default function OwnWalletHistoryPage() {
  if (!FLAGS.ownWalletDeposits) notFound();
  const { t } = useI18n();
  return (
    <Screen title={t("intents.own.history.title")} backLabel={t("common.back")}>
      <OwnWalletHistory />
    </Screen>
  );
}
