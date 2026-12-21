"use client";

import { Screen } from "@/components/ui/screen";
import { OptionCard } from "@/components/ui/option-card";
import { NetworkLogo, NetworkLogoStack } from "@/components/ui/network-logos";
import { SendUsdcOnBase } from "@/components/cashflow/send-usdc-on-base";
import { typography } from "@/constants/typography";

import { useI18n } from "@/lib/i18n/i18n-context";
import { FLAGS } from "@/lib/flags";
import { BASE_NETWORK, NETWORKS } from "@/lib/intents/networks";

type Destination = "base" | "networks";

/** Display order the designs ask for on the "other networks" option. */
const STACK_ORDER = ["tron", "btc", "eth", "bsc", "op", "arb", "near"] as const;
const STACK = STACK_ORDER.map((id) => NETWORKS.find((n) => n.id === id)!);

export default function WithdrawToWalletScreen() {
  // Without Aurora there is only one way out, so skip straight to it.
  if (!FLAGS.multichainDeposits) return <SendUsdcOnBase />;
  return <DestinationPicker />;
}

function DestinationPicker() {
  const { t } = useI18n();

  return (
    <Screen
      title={t("cashflow.withdrawWallet.title")}
      backLabel={t("common.back")}
    >
      <h2 style={typography.display3} className="mb-6">
        {t("cashflow.withdrawWallet.question")}
      </h2>

      <div className="flex flex-col gap-3">
        <OptionCard
          title={t("cashflow.withdrawWallet.base")}
          description={t("cashflow.withdrawWallet.baseHint")}
          leading={<NetworkLogo network={BASE_NETWORK} size={24} />}
          href="/withdraw/wallet/base"
        />
        <OptionCard
          title={t("cashflow.withdrawWallet.other")}
          description={t("cashflow.withdrawWallet.otherHint")}
          leading={<NetworkLogoStack networks={STACK} />}
          href="/withdraw/wallet/networks"
        />
      </div>
    </Screen>
  );
}
