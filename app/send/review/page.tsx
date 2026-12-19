"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { Screen } from "@/components/ui/screen";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/ui/avatar";
import { ListRow } from "@/components/ui/list-row";
import { DetailRow } from "@/components/ui/detail-row";
import { FeeNote } from "@/components/ui/fee-note";
import { PriceUpdated, PriceValue } from "@/components/ui/price-updated";
import { Callout } from "@/components/ui/callout";
import { typography } from "@/constants/typography";

import { useI18n } from "@/lib/i18n/i18n-context";
import { gasErrorMessage } from "@/lib/gas/gas-error";
import { LOCALES } from "@/lib/i18n/languages";
import { useContacts } from "@/lib/contacts/contacts-context";
import { countryName, displayName, payoutReferenceDisplay } from "@/lib/contacts/contacts";
import { useSend } from "@/lib/send/send-context";
import { useMoney } from "@/lib/money/money-context";
import { PriceUnavailable, repriceSell, worsens } from "@/lib/money/live-quote";
import { useLiveQuote } from "@/lib/money/use-live-quote";
import { readRate } from "@/lib/money/rates";
import { usePrivy } from "@privy-io/react-auth";
import { useP2pWalletClient } from "@/hooks/use-p2p-wallet-client";

export default function SendReviewStep() {
  const router = useRouter();
  const { t, language } = useI18n();
  const { findContact, loaded } = useContacts();
  const { contactId, quote, setQuote, placeOrder, reset } = useSend();
  const { format } = useMoney();
  const getWalletClient = useP2pWalletClient();
  const { getAccessToken } = usePrivy();

  const contact = contactId ? findContact(contactId) : undefined;
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A Ruma contact receives the USDC sent as-is: no rate, no conversion, nothing to refresh.
  const isRuma = contact?.payout.kind === "ruma";
  const live = useLiveQuote({
    quote,
    setQuote,
    requote: async (q) => repriceSell(q, await readRate("USD", q.receive.currency, contact?.country)),
    worsens: worsens.sell,
    paused: submitting || isRuma,
  });

  useEffect(() => {
    // `submitting` matters because placing the order clears the draft, which
    // would otherwise trip this guard and bounce back to step one mid-navigation.
    if (loaded && !submitting && (!contact || !quote)) router.replace("/send");
  }, [loaded, submitting, contact, quote, router]);

  if (!contact || !quote) return null;

  const name = displayName(contact);

  const handleSend = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const { walletClient, address, gasCharges, signTypedData } = await getWalletClient();
      const placing = isRuma ? quote : await live.confirm(quote);
      if (!placing) return setSubmitting(false);
      const order = await placeOrder({ quote: placing, contact, walletClient, userAddress: address, gasCharges, signTypedData, getToken: getAccessToken });
      reset();
      router.replace(`/send/${order.id}`);
    } catch (err) {
      if (err instanceof PriceUnavailable) setError(t("price.unavailable"));
      else if (!(await live.refusedOverPrice(err, quote))) {
        const reason = gasErrorMessage(err, t, format, { kind: "local", currency: quote.receive.currency, rate: quote.rate }) ?? (err instanceof Error ? err.message : String(err));
        setError(t("sendFlow.step3.orderFailed", { error: reason }));
      }
      setSubmitting(false);
    }
  };

  return (
    <Screen
      title={t("sendFlow.step3.title")}
      backLabel={t("common.back")}
      step={{ current: 3, total: 3 }}
      footer={
        <>
          <Button variant="black" onClick={handleSend} disabled={submitting}>
            {submitting ? t("sendFlow.step3.placing") : t("sendFlow.step3.send", { amount: format(quote.total) })}
          </Button>
          {error && (
            <p style={typography.body5} className="mt-3 text-center text-danger">
              {error}
            </p>
          )}
          <p style={typography.body5} className="mt-3 text-center text-text-secondary">
            {t("sendFlow.step3.legal")} {" "} <a href="https://www.p2p.lol/tnc" target="_blank" className="font-bold">{t("common.terms")}</a>
          </p>
        </>
      }
    >
      <Card>
        <ListRow
          leading={<Avatar name={name} />}
          title={contact.name}
          subtitle={[payoutReferenceDisplay(contact, language), contact.country && countryName(contact.country, language)].filter(Boolean).join(" · ")}
          chevron
          onClick={() => router.replace("/send")}
        />
      </Card>

      <Card className="mt-4 px-5 py-3">
        <DetailRow label={t("sendFlow.step3.youSend")} value={format(quote.send)} />
        <DetailRow label={t("sendFlow.step3.cost")} value={format(quote.fee)} />
        <DetailRow label={t("sendFlow.step3.total")} value={format(quote.total)} emphasis />

        <div className="my-2 border-t border-border-light" />

        {isRuma ? (
          <DetailRow label={t("sendFlow.step3.receives", { name })} value={format(quote.send)} emphasis />
        ) : (
          <>
            <DetailRow
              label={t("sendFlow.step3.rate")}
              value={new Intl.NumberFormat(LOCALES[language], { maximumFractionDigits: 2 }).format(quote.rate)}
            />
            <DetailRow
              label={t("sendFlow.step3.receives", { name })}
              // Symbol and code together read as "R$256,04 BRL"; the designs show the code alone.
              value={<PriceValue moved={live.moved}>{`${format(quote.receive, { symbol: false })} ${quote.receive.currency}`}</PriceValue>}
              emphasis
            />
            <PriceUpdated show={live.moved} />
          </>
        )}
        <DetailRow label={t("sendFlow.step3.arrives")} value={t("sendFlow.step3.arrivesValue")} />
      </Card>

      {!isRuma && (
        <Callout className="mt-4">
          {t("sendFlow.step3.lockNote", { name })}
          <FeeNote fee={quote.fee} />
        </Callout>
      )}
    </Screen>
  );
}
