"use client";

import { useState } from "react";
import { usePrivy } from "@privy-io/react-auth";
import { Copy } from "lucide-react";

import { Screen } from "@/components/ui/screen";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { QrCode } from "@/components/ui/qr-code";
import { DetailRow } from "@/components/ui/detail-row";
import { typography } from "@/constants/typography";

import { AddressText } from "@/components/cashflow/address-text";
import { TopUpNotice } from "@/components/links/top-up-notice";
import { useI18n } from "@/lib/i18n/i18n-context";

export function ReceiveAddress() {
  const { t } = useI18n();
  const { user } = usePrivy();
  const address = user?.wallet?.address;
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    if (!address) return;
    await navigator.clipboard.writeText(address);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Screen
      title={t("cashflow.receive.title")}
      backLabel={t("common.back")}
      footer={
        address ? (
          <Button variant="black" onClick={copy}>
            <Copy size={18} />
            {copied ? t("cashflow.receive.copied") : t("cashflow.receive.copy")}
          </Button>
        ) : undefined
      }
    >
      <TopUpNotice />

      {/* Sending on the wrong network loses the funds, so this is a warning, not a hint. */}
      <Callout>{t("cashflow.receive.hint")}</Callout>

      {address ? (
        <>
          <div className="mt-5 flex justify-center">
            <QrCode value={address} label={t("cashflow.receive.address")} />
          </div>

          <Card className="mt-4 px-5 py-5 text-center">
            <p style={typography.body3} className="mb-2 text-text-tertiary">
              {t("cashflow.receive.address")}
            </p>
            <AddressText address={address} onCopy={copy} />
          </Card>

          <Card className="mt-4 px-5 py-3">
            <DetailRow label={t("cashflow.receive.network")} value="Base" />
            <DetailRow label={t("cashflow.receive.asset")} value="USDC" />
          </Card>
        </>
      ) : (
        <p style={typography.body3} className="mt-5 text-text-secondary">
          {t("cashflow.receive.noWallet")}
        </p>
      )}
    </Screen>
  );
}
