"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { Screen } from "@/components/ui/screen";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Keypad } from "@/components/ui/keypad";
import { typography } from "@/constants/typography";

import { useI18n } from "@/lib/i18n/i18n-context";
import { LOCALES } from "@/lib/i18n/languages";
import { useMoney } from "@/lib/money/money-context";
import { usePay } from "@/lib/pay/pay-context";
import { buildPayQuote, localCurrencyForCountry } from "@/lib/pay/quote";
import { PRICE_REFRESH_MS, useRate } from "@/lib/money/rates";
import { convert } from "@/lib/money/money";
import { appendDecimal, appendDigit, backspace, formatDraft, toMoney } from "@/lib/money/amount-input";
import { useResidency } from "@/lib/settings/residency-context";
import { payQrAvailable } from "@/lib/flags";
import { useP2pFees } from "@/lib/fees/use-p2p-fees";
import { usePrivy } from "@privy-io/react-auth";
import { useUsdcBalance } from "@/hooks/use-usdc-balance";
import { balanceToMoney, fitsBalance, maxSend, sendCosts } from "@/lib/withdraw/amount";
import { CostBreakdown } from "@/components/ui/cost-breakdown";

export default function PayAmountStep() {
  const router = useRouter();
  const { t, language } = useI18n();
  const { format } = useMoney();
  const { setQuote } = usePay();
  const { country, loaded } = useResidency();

  const [draft, setDraft] = useState("");
  const { user } = usePrivy();
  const { balance, error: balanceError } = useUsdcBalance(user?.wallet?.address);

  const currency = country ? localCurrencyForCountry(country) : "USD";
  // When p2p.me bills its small-order fee, Ruma drops its minimum.
  const p2pFees = useP2pFees(country);
  const { rate, loading, error } = useRate("USD", currency, country ?? undefined, undefined, undefined, PRICE_REFRESH_MS);

  if (!loaded) return null;

  if (!payQrAvailable(country)) {
    return (
      <Screen title={t("payFlow.amount.title")} backLabel={t("common.back")}>
        <p style={typography.body3} className="text-text-secondary">
          {t("payFlow.unavailable")}
        </p>
      </Screen>
    );
  }

  if (!country) {
    return (
      <Screen
        title={t("payFlow.amount.title")}
        backLabel={t("common.back")}
        footer={
          <Button variant="black" onClick={() => router.push("/settings")}>
            {t("payFlow.amount.setCountry")}
          </Button>
        }
      >
        <p style={typography.body3} className="text-text-secondary">
          {t("payFlow.amount.needsCountry")}
        </p>
      </Screen>
    );
  }

  const local = toMoney(draft, currency);
  const usdc = local.amount > 0n && rate !== null ? convert(local, 1 / rate, "USD") : null;
  const available = balance !== null ? balanceToMoney(balance) : null;
  // Ruma's fee, p2p.me's small-order fee and the gas leave the balance too.
  const max = available !== null ? maxSend(available, null, p2pFees, "pay") : null;
  const overBalance = usdc !== null && available !== null && !fitsBalance(usdc, available, p2pFees, "pay");
  const costs = usdc ? sendCosts(usdc, p2pFees, "pay") : null;
  const ready = local.amount > 0n && rate !== null && !overBalance;

  const separator =
    new Intl.NumberFormat(LOCALES[language]).formatToParts(1.1).find((p) => p.type === "decimal")?.value ??
    ".";

  const handleContinue = () => {
    if (rate === null) return;
    setQuote(buildPayQuote(local, rate, country, p2pFees));
    router.push("/pay/review");
  };

  return (
    <Screen
      title={t("payFlow.amount.title")}
      backLabel={t("common.back")}
      step={{ current: 1, total: 2 }}
      footer={
        <Button variant="black" onClick={handleContinue} disabled={!ready}>
          {t("payFlow.amount.continue")}
        </Button>
      }
    >
      <div
        style={typography.heading4}
        className="flex justify-center mb-3 rounded-full border border-warning-border bg-warning-background px-3 py-1 text-warning"
      >
        {t("payFlow.amount.warning")}
      </div>
      <p style={typography.body3} className="text-text-secondary">
        {t("payFlow.amount.hint")}
      </p>

      <div className="mt-8 text-center">
        <p style={typography.body3} className="text-text-tertiary">
          {t("payFlow.amount.paying")}
        </p>
        <p style={typography.display1} className="mt-1 break-all">
          {formatDraft(draft, LOCALES[language], currency) || "0"}
          <small className="ml-1 text-2xl text-text-secondary">{currency}</small>
        </p>
      </div>

      <Card className="mt-5 flex items-center justify-between gap-3 px-4 py-4">
        <p style={typography.heading4}>{t("payFlow.amount.usdc")}</p>
        <p style={typography.heading4} className={error ? "text-danger" : undefined}>
          {loading ? t("sendFlow.step2.rateLoading") : error ? t("sendFlow.step2.rateError") : usdc ? format(usdc) : "—"}
        </p>
      </Card>

      <p style={typography.body4} className="mt-2 px-1 text-text-secondary">
        {t("payFlow.amount.available", { amount: max ? format(max) : balanceError ? "—" : "…" })}
      </p>
      {costs && <CostBreakdown costs={costs} className="mt-2 px-1" />}
      {overBalance && (
        <p style={typography.body4} className="mt-2 px-1 text-danger">
          {t("payFlow.amount.overBalance")}
        </p>
      )}

      <div className="mt-3">
        <Keypad
          decimalSeparator={separator}
          backspaceLabel={t("common.back")}
          onDigit={(digit) => setDraft(appendDigit(draft, digit))}
          onDecimal={() => setDraft(appendDecimal(draft))}
          onBackspace={() => setDraft(backspace(draft))}
        />
      </div>
    </Screen>
  );
}
