"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { usePrivy } from "@privy-io/react-auth";
import type { Address } from "viem";

import { Screen } from "@/components/ui/screen";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { DetailRow } from "@/components/ui/detail-row";
import { FeeNote } from "@/components/ui/fee-note";
import { PriceUpdated, PriceValue } from "@/components/ui/price-updated";
import { Callout } from "@/components/ui/callout";
import { typography } from "@/constants/typography";

import { useI18n } from "@/lib/i18n/i18n-context";
import { gasErrorMessage } from "@/lib/gas/gas-error";
import { LOCALES } from "@/lib/i18n/languages";
import { useMoney } from "@/lib/money/money-context";
import { PriceUnavailable, worsens } from "@/lib/money/live-quote";
import { useLiveQuote } from "@/lib/money/use-live-quote";
import { readRate } from "@/lib/money/rates";
import { readP2pFees } from "@/lib/fees/use-p2p-fees";
import { p2pBuyCountryOverrideRate, p2pBuyRateProvider } from "@/lib/money/p2p-prices";
import { buildDepositQuote } from "@/lib/deposit/quote";
import { useDeposit } from "@/lib/deposit/deposit-context";
import { countryName, sdkCurrencyForCountry } from "@/lib/contacts/contacts";
import { getP2pOrders } from "@/lib/send/p2p-orders";
import { useTxLimits } from "@/hooks/use-tx-limits";
import { useP2pWalletClient } from "@/hooks/use-p2p-wallet-client";
import { USDC_DECIMALS } from "@/lib/usdc";

/** Local currencies all use 2 decimals; p2p.me amounts are always 6-decimal bigints. */
const TO_SDK_SCALE = 10_000n;

export default function AddMoneyBankReviewScreen() {
  const router = useRouter();
  const { t, language } = useI18n();
  const { quote, setQuote, placeOrder, reset } = useDeposit();
  const { format } = useMoney();
  const { user, getAccessToken } = usePrivy();
  const address = user?.wallet?.address as Address | undefined;
  const { limits } = useTxLimits(address, quote?.country);
  const getWalletClient = useP2pWalletClient();

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feeLabel, setFeeLabel] = useState<string>("...");
  const live = useLiveQuote({
    quote,
    setQuote,
    requote: async (q) => {
      const [rate, fees] = await Promise.all([
        readRate("USD", q.local.currency, q.country, p2pBuyRateProvider, p2pBuyCountryOverrideRate),
        readP2pFees(q.country),
      ]);
      return buildDepositQuote(q.local, rate, q.country, fees);
    },
    worsens: worsens.buy,
    paused: submitting,
  });

  useEffect(() => {
    // `submitting` matters because placing the order clears the quote, which
    // would otherwise trip this guard and bounce back to the amount step mid-navigation.
    if (!submitting && !quote) router.replace("/add-money/bank");
  }, [submitting, quote, router]);

  useEffect(() => {
    if (!quote) return;
    const currency = sdkCurrencyForCountry(quote.country);
    getP2pOrders()
      .getFeeConfig({ currency })
      .match(
        (cfg) => {
          const usdcAmount = quote.usdc.amount * TO_SDK_SCALE;
          if (usdcAmount > 0n && usdcAmount <= cfg.smallOrderThreshold) {
            const fee = Number(cfg.smallOrderFixedFeeBuy) / 10 ** USDC_DECIMALS;
            setFeeLabel(`$${fee.toFixed(2)} USDC`);
          } else {
            setFeeLabel(t("depositFlow.review.standardFee"));
          }
        },
        () => setFeeLabel(t("depositFlow.review.standardFee"))
      );
  }, [quote, t]);

  if (!quote) return null;

  // The limit is only known once read; if the read fails, the contract stays the final word.
  const overLimit = limits !== null && quote.usdc.amount > limits.buy.amount;

  const handleConfirm = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const { walletClient, address, gasCharges, signTypedData } = await getWalletClient();
      const placing = await live.confirm(quote);
      if (!placing) return setSubmitting(false);
      const order = await placeOrder({ quote: placing, walletClient, userAddress: address, gasCharges, signTypedData, getToken: getAccessToken });
      reset();
      router.replace(`/add-money/bank/${order.id}`);
    } catch (err) {
      if (err instanceof PriceUnavailable) setError(t("price.unavailable"));
      else if (!(await live.refusedOverPrice(err, quote))) {
        const reason = gasErrorMessage(err, t, format, { kind: "local", currency: quote.local.currency, rate: quote.rate }) ?? (err instanceof Error ? err.message : String(err));
        setError(t("depositFlow.review.orderFailed", { error: reason }));
      }
      setSubmitting(false);
    }
  };

  return (
    <Screen
      title={t("depositFlow.review.title")}
      backLabel={t("common.back")}
      step={{ current: 2, total: 2 }}
      footer={
        <>
          <Button variant="black" onClick={handleConfirm} disabled={submitting || overLimit}>
            {submitting ? t("depositFlow.review.placing") : t("depositFlow.review.confirm", { amount: format(quote.local) })}
          </Button>
          {error && (
            <p style={typography.body5} className="mt-3 text-center text-danger">
              {error}
            </p>
          )}
          <p style={typography.body5} className="mt-3 text-center text-text-secondary">
            {t("depositFlow.review.legal")}{" "}
            <a href="https://www.p2p.lol/tnc" target="_blank" rel="noopener noreferrer" className="font-bold">
              {t("common.terms")}
            </a>
          </p>
        </>
      }
    >
      <Card className="px-5 py-3">
        <DetailRow label={t("depositFlow.review.paying")} value={format(quote.local)} emphasis />
        <DetailRow label={t("depositFlow.review.country")} value={countryName(quote.country, language)} />
      </Card>

      <Card className="mt-4 px-5 py-3">
        <DetailRow label={t("depositFlow.review.usdc")} value={<PriceValue moved={live.moved}>{format(quote.usdc)}</PriceValue>} emphasis />
        <PriceUpdated show={live.moved} />
        <DetailRow label={t("depositFlow.review.cost")} value={feeLabel} />
        {quote.fee.amount > 0n && <DetailRow label={t("cashflow.rumaFee")} value={format(quote.fee)} />}

        <div className="my-2 border-t border-border-light" />

        <DetailRow
          label={t("depositFlow.review.rate")}
          value={`1 USDC = ${new Intl.NumberFormat(LOCALES[language], { maximumFractionDigits: 2 }).format(
            quote.rate
          )} ${quote.local.currency}`}
        />
      </Card>

      {overLimit && (
        <p style={typography.body4} className="mt-3 text-danger">
          {t("depositFlow.amount.limit.exceeded")}
        </p>
      )}

      <Callout className="mt-4">
        {t("depositFlow.review.hint")}
        <FeeNote fee={quote.fee} />
      </Callout>
    </Screen>
  );
}
