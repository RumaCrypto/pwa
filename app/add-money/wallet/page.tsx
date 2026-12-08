"use client";

import { Screen } from "@/components/ui/screen";
import { OptionCard } from "@/components/ui/option-card";
import { NetworkLogo, NetworkLogoStack } from "@/components/ui/network-logos";
import { ReceiveAddress } from "@/components/cashflow/receive-address";
import { typography } from "@/constants/typography";

import { useI18n } from "@/lib/i18n/i18n-context";
import { FLAGS } from "@/lib/flags";
import { BASE_NETWORK, depositNetworks } from "@/lib/intents/networks";

type Source = "base" | "networks";

export default function AddFromWalletScreen() {
  // Without Aurora there is only one way in, so skip straight to it.
  if (!FLAGS.multichainDeposits) return <ReceiveAddress />;
  return <SourcePicker />;
}

function SourcePicker() {
  const { t } = useI18n();

  return (
    <Screen
      title={t("cashflow.wallet.title")}
      backLabel={t("common.back")}
    >
      <h2 style={typography.display3} className="mb-6">
        {t("cashflow.wallet.question")}
      </h2>

      <div className="flex flex-col gap-3">
        <OptionCard
          title={t("cashflow.wallet.base")}
          description={t("cashflow.wallet.baseHint")}
          leading={<NetworkLogo network={BASE_NETWORK} size={24} />}
          href="/add-money/wallet/base"
        />
        <OptionCard
          title={t("cashflow.wallet.other")}
          description={t("cashflow.wallet.otherHint")}
          leading={<NetworkLogoStack networks={depositNetworks()} />}
          href="/add-money/wallet/networks"
        />
      </div>
    </Screen>
  );
}
