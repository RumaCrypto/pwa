"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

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
import { buildPayQuote } from "@/lib/pay/quote";
import { usePay } from "@/lib/pay/pay-context";
import { countryName } from "@/lib/contacts/contacts";
import { usePrivy } from "@privy-io/react-auth";
import { useTxLimits } from "@/hooks/use-tx-limits";
import { useP2pWalletClient } from "@/hooks/use-p2p-wallet-client";

export default function PayReviewScreen() {
  const router = useRouter();
  const { t, language } = useI18n();
  const { quote, setQuote, placeOrder, reset } = usePay();
  const { format } = useMoney();
  const { user, getAccessToken } = usePrivy();
  // The business is paid in its own corridor, so that is the limit that applies.
  const { limits } = useTxLimits(user?.wallet?.address, quote?.country);
  const getWalletClient = useP2pWalletClient();

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const live = useLiveQuote({
    quote,
    setQuote,
    requote: async (q) => {
      const [rate, fees] = await Promise.all([readRate("USD", q.local.currency, q.country), readP2pFees(q.country)]);
      return buildPayQuote(q.local, rate, q.country, fees);
    },
    worsens: worsens.pay,
    paused: submitting,
  });

  useEffect(() => {
    // `submitting` matters because placing the order clears the quote, which
    // would otherwise trip this guard and bounce back to the amount step mid-navigation.
    if (!submitting && !quote) router.replace("/pay");
  }, [submitting, quote, router]);

  if (!quote) return null;

  // The limit caps the USDC sold, not the fiat the business receives.
  const sellLimit = limits ? limits.sell : null;
  const overLimit = sellLimit !== null && quote.usdc.amount > sellLimit.amount;

  const handleConfirm = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const { walletClient, address, gasCharges, signTypedData } = await getWalletClient();
      const placing = await live.confirm(quote);
      if (!placing) return setSubmitting(false);
      const order = await placeOrder({ quote: placing, walletClient, userAddress: address, gasCharges, signTypedData, getToken: getAccessToken });
      reset();
      router.replace(`/pay/${order.id}`);
    } catch (err) {
      if (err instanceof PriceUnavailable) setError(t("price.unavailable"));
      else if (!(await live.refusedOverPrice(err, quote))) {
        const reason = gasErrorMessage(err, t, format, { kind: "local", currency: quote.local.currency, rate: quote.rate }) ?? (err instanceof Error ? err.message : String(err));
        setError(t("payFlow.review.orderFailed", { error: reason }));
      }
      setSubmitting(false);
    }
  };

  return (
    <Screen
      title={t("payFlow.review.title")}
      backLabel={t("common.back")}
      step={{ current: 2, total: 2 }}
      footer={
        <>
          <Button variant="black" onClick={handleConfirm} disabled={submitting || overLimit}>
            {submitting ? t("payFlow.review.placing") : t("payFlow.review.confirm", { amount: format(quote.total) })}
          </Button>
          {error && (
            <p style={typography.body5} className="mt-3 text-center text-danger">
              {error}
            </p>
          )}
          <p style={typography.body5} className="mt-3 text-center text-text-secondary">
            {t("payFlow.review.legal")}
          </p>
        </>
      }
    >
      <Card className="px-5 py-3">
        <DetailRow label={t("payFlow.review.paying")} value={format(quote.local)} emphasis />
        <DetailRow label={t("payFlow.review.country")} value={countryName(quote.country, language)} />
      </Card>

      <Card className="mt-4 px-5 py-3">
        <DetailRow label={t("payFlow.review.usdc")} value={format(quote.usdc)} />
        <DetailRow label={t("payFlow.review.cost")} value={format(quote.fee)} />
        {quote.orderFee && quote.orderFee.amount > 0n && (
          <DetailRow label={t("payFlow.review.orderFee")} value={format(quote.orderFee)} />
        )}
        <DetailRow label={t("payFlow.review.total")} value={<PriceValue moved={live.moved}>{format(quote.total)}</PriceValue>} emphasis />
        <PriceUpdated show={live.moved} />

        <div className="my-2 border-t border-border-light" />

        <DetailRow
          label={t("payFlow.review.rate")}
          value={`1 USDC = ${new Intl.NumberFormat(LOCALES[language], { maximumFractionDigits: 2 }).format(
            quote.rate
          )} ${quote.local.currency}`}
        />
      </Card>

      {overLimit && (
        <p style={typography.body4} className="mt-3 text-danger">
          {t("sendFlow.step2.overLimit", { limit: format(sellLimit!) })}
        </p>
      )}

      <Callout className="mt-4">
        {t("payFlow.review.hint")}
        <FeeNote fee={quote.fee} />
      </Callout>
    </Screen>
  );
}
