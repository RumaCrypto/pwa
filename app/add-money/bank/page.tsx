"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { usePrivy } from "@privy-io/react-auth";
import clsx from "clsx";

import { Screen } from "@/components/ui/screen";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Keypad } from "@/components/ui/keypad";
import { typography } from "@/constants/typography";

import { useI18n } from "@/lib/i18n/i18n-context";
import { LOCALES } from "@/lib/i18n/languages";
import { useMoney } from "@/lib/money/money-context";
import { useDeposit } from "@/lib/deposit/deposit-context";
import { buildDepositQuote, leftAfterFees, localCurrencyForCountry, usdcToBuy } from "@/lib/deposit/quote";
import { suggestedDraft } from "@/lib/links/pending-link";
import { formatLinkAmount } from "@/lib/links/rules";
import { displayCents } from "@/lib/links/screen-state";
import { usePendingTopUp } from "@/lib/links/use-reminder";
import { PRICE_REFRESH_MS, useRate } from "@/lib/money/rates";
import { p2pBuyRateProvider, p2pBuyCountryOverrideRate } from "@/lib/money/p2p-prices";
import { convert } from "@/lib/money/money";
import { appendDecimal, appendDigit, backspace, formatDraft, toMoney } from "@/lib/money/amount-input";
import { useResidency } from "@/lib/settings/residency-context";
import { useTxLimits } from "@/hooks/use-tx-limits";
import { toUsdcUnits } from "@/lib/fees/ramp-fee";
import { useP2pFees } from "@/lib/fees/use-p2p-fees";

export default function AddMoneyBankAmountStep() {
  const router = useRouter();
  const { t, language } = useI18n();
  const { format } = useMoney();
  const { setQuote } = useDeposit();
  const { country, loaded } = useResidency();
  const { user } = usePrivy();

  // Null until they type: the first key replaces the suggestion, and backspace edits it.
  const [typed, setTyped] = useState<string | null>(null);
  const topUp = usePendingTopUp();

  const currency = country ? localCurrencyForCountry(country) : "USD";
  // When p2p.me bills its small-order fee, Ruma drops its minimum.
  const p2pFees = useP2pFees(country);
  const { rate, loading, error } = useRate(
    "USD",
    currency,
    country ?? undefined,
    p2pBuyRateProvider,
    p2pBuyCountryOverrideRate,
    PRICE_REFRESH_MS
  );
  const { limits: txLimits, loading: limitLoading } = useTxLimits(user?.wallet?.address, country);
  const limit = txLimits?.buy ?? null;

  if (!loaded) return null;

  if (!country) {
    return (
      <Screen
        title={t("depositFlow.amount.title")}
        backLabel={t("common.back")}
        footer={
          <Button variant="black" onClick={() => router.push("/settings")}>
            {t("depositFlow.amount.setCountry")}
          </Button>
        }
      >
        <p style={typography.body3} className="text-text-secondary">
          {t("depositFlow.amount.needsCountry")}
        </p>
      </Screen>
    );
  }

  const suggested = topUp && rate !== null ? suggestedDraft(usdcToBuy(topUp.suggested, p2pFees), rate, currency) : "";
  const draft = typed ?? suggested;
  const local = toMoney(draft, currency);
  const usdc = local.amount > 0n && rate !== null ? convert(local, 1 / rate, "USD") : null;
  // Explains why it is more than what they were told to add.
  const left = typed === null && usdc ? leftAfterFees(usdc, p2pFees) : null;
  const hasFee = left !== null && usdc !== null && left < toUsdcUnits(usdc);
  // The limit is only known once read; if the read fails, the contract stays the final word.
  const overLimit = usdc !== null && limit !== null && usdc.amount > limit.amount;
  const ready = local.amount > 0n && rate !== null && !limitLoading && !overLimit;

  const separator =
    new Intl.NumberFormat(LOCALES[language]).formatToParts(1.1).find((p) => p.type === "decimal")?.value ??
    ".";

  const handleContinue = () => {
    if (rate === null) return;
    setQuote(buildDepositQuote(local, rate, country, p2pFees));
    router.push("/add-money/bank/review");
  };

  return (
    <Screen
      title={t("depositFlow.amount.title")}
      backLabel={t("common.back")}
      step={{ current: 1, total: 2 }}
      footer={
        <Button variant="black" onClick={handleContinue} disabled={!ready}>
          {t("depositFlow.amount.continue")}
        </Button>
      }
    >
      {/* One place for both, so the keypad doesn't move when the first one goes. */}
      <div style={typography.body3} className="grid text-text-secondary *:col-start-1 *:row-start-1">
        {hasFee && <p>{t("links.feeIncluded", { amount: formatLinkAmount(displayCents(left, "down"), language) })}</p>}
        <p className={clsx(hasFee && "invisible")}>{t("depositFlow.amount.hint")}</p>
      </div>

      <div className="mt-4 text-center">
        <p style={typography.body3} className="text-text-tertiary">
          {t("depositFlow.amount.sending")}
        </p>
        <p style={typography.display1} className="mt-1 break-all">
          {formatDraft(draft, LOCALES[language], currency) || "0"}
          <small className="ml-1 text-2xl text-text-secondary">{currency}</small>
        </p>
      </div>

      <Card className="mt-5 flex items-center justify-between gap-3 px-4 py-3">
        <p style={typography.heading4}>{t("depositFlow.amount.usdc")}</p>
        <p style={typography.heading4} className={error ? "text-danger" : undefined}>
          {loading ? t("sendFlow.step2.rateLoading") : error ? t("sendFlow.step2.rateError") : usdc ? format(usdc) : "—"}
        </p>
      </Card>

      <button onClick={() => router.push("/limits")} className="mt-3 block w-full text-left">
        {/* Two short lines in every state: any more hides the last row of keys on a phone. */}
        <Card className="px-4 py-3">
          <p style={typography.heading4}>
            {limitLoading
              ? t("common.loading")
              : limit
                ? t("depositFlow.amount.limit.title", { amount: format(limit) })
                : t("depositFlow.amount.limit.unknown")}
          </p>
          <div className="flex items-center justify-between gap-3">
            <p style={typography.body5} className={overLimit ? "text-danger" : "text-text-secondary"}>
              {overLimit ? t("depositFlow.amount.limit.exceeded") : t("depositFlow.amount.limit.subtitle")}
            </p>
            <Badge variant="dark">{t("home.limit.action")}</Badge>
          </div>
        </Card>
      </button>

      <div className="mt-3">
        <Keypad
          decimalSeparator={separator}
          backspaceLabel={t("common.back")}
          onDigit={(digit) => setTyped(appendDigit(typed ?? "", digit))}
          onDecimal={() => setTyped(appendDecimal(typed ?? ""))}
          onBackspace={() => setTyped(backspace(draft))}
        />
      </div>
    </Screen>
  );
}
