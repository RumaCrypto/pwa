"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { usePrivy } from "@privy-io/react-auth";
import { Check, Copy, ExternalLink } from "lucide-react";
import type { Address } from "viem";

import { Screen } from "@/components/ui/screen";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { DetailRow } from "@/components/ui/detail-row";
import { AddContactSheet } from "@/components/contacts/add-contact-sheet";
import { ActivityIcon, HIDDEN_AMOUNT, useActivityFormat, useActivityTitle, useCounterparty } from "@/components/activity/activity-row";
import { typography } from "@/constants/typography";

import { useI18n } from "@/lib/i18n/i18n-context";
import { useActivity, type ActivityEntry } from "@/lib/activity/activity";
import { isPersonWallet } from "@/lib/activity/counterparty";
import { useBalanceHidden } from "@/lib/settings/home-card-settings";
import { formatDayAndTime } from "@/lib/datetime";
import { truncateAddress } from "@/lib/format";
import { baseTxUrl } from "@/lib/intents/explorers";
import { baseClient } from "@/lib/viem";

export default function ActivityDetailScreen() {
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const { t } = useI18n();
  const { ready, authenticated, user } = usePrivy();
  const { entries } = useActivity(user?.wallet?.address);

  useEffect(() => {
    if (ready && !authenticated) router.replace("/onboarding");
  }, [ready, authenticated, router]);

  const entry = entries?.find((e) => e.id === decodeURIComponent(id));
  const goHome = () => router.replace("/home");

  if (entry) return <Detail entry={entry} entries={entries ?? []} onBack={goHome} />;

  return (
    <Screen title={t("activity.detail.title")} onBack={goHome} backLabel={t("common.back")}>
      {entries === null ? (
        <p style={typography.body3} className="text-text-secondary">
          {t("common.loading")}
        </p>
      ) : (
        <div className="flex flex-col items-center px-6 py-8 text-center">
          <p style={typography.heading4}>{t("activity.detail.notFoundTitle")}</p>
          <p style={typography.body3} className="mt-1 text-text-secondary">
            {t("activity.detail.notFoundBody")}
          </p>
          <Button variant="secondary" onClick={goHome} className="mt-6">
            {t("sendFlow.track.backHome")}
          </Button>
        </div>
      )}
    </Screen>
  );
}

function Detail({ entry, entries, onBack }: { entry: ActivityEntry; entries: ActivityEntry[]; onBack: () => void }) {
  const { t, language } = useI18n();
  const money = useActivityFormat();
  const [balanceHidden] = useBalanceHidden();
  const counterparty = useCounterparty(entry);
  const title = useActivityTitle(entry, counterparty);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [isPerson, setIsPerson] = useState(false);

  const self = counterparty.type === "self";
  const outgoing = entry.kind === "sent" && !self;
  const amounts = money.entry(entry);
  // Same numbers as the list it was opened from.
  const balance = useMemo(() => money.balances(entries).get(entry.id), [money, entries, entry.id]);
  const address = counterparty.type === "address" || counterparty.type === "contact" ? counterparty.address : null;
  const explorer = entry.hash ? baseTxUrl(entry.hash) : null;
  // Only people get offered: a contract or Ruma's plumbing can't receive a send safely.
  const canSave = counterparty.type === "address" && isPerson;

  useEffect(() => {
    if (counterparty.type !== "address" || !address) return;
    let active = true;
    Promise.all([baseClient.getCode({ address: address as Address }), baseClient.getTransactionCount({ address: address as Address })])
      .then(([code, txCount]) => active && setIsPerson(isPersonWallet(code, txCount)))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [counterparty.type, address]);

  const copyAddress = async () => {
    if (!address) return;
    await navigator.clipboard.writeText(address);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Screen
      title={t("activity.detail.title")}
      onBack={onBack}
      backLabel={t("common.back")}
      footer={canSave ? <Button onClick={() => setSaving(true)}>{t("activity.detail.saveContact")}</Button> : undefined}
    >
      {canSave && address && (
        <AddContactSheet open={saving} onClose={() => setSaving(false)} initial={{ kind: "ruma", reference: address }} />
      )}

      <div className="flex flex-col items-center text-center">
        <ActivityIcon entry={entry} counterparty={counterparty} size={22} className="h-14 w-14" />
        <p style={typography.body2} className="mt-4 text-text-secondary">
          {title}
        </p>
        <p style={typography.display4} className={outgoing || self ? "mt-1 text-text" : "mt-1 text-success"}>
          {amounts.total}
        </p>
        {self ? (
          <p style={typography.body4} className="mt-1 text-text-secondary">
            {t("activity.detail.selfBalance")}
          </p>
        ) : (
          amounts.costShows &&
          amounts.cost && (
            <p style={typography.body4} className="mt-1 text-text-secondary">
              {t(outgoing ? "activity.detail.includesNetworkCost" : "activity.detail.networkCostDeducted", { amount: amounts.cost })}
            </p>
          )
        )}
      </div>

      <Card className="mt-8 px-4 py-2">
        <DetailRow label={t("activity.detail.status")} value={t(`home.activity.status.${entry.status}`)} />
        <DetailRow label={t("activity.detail.date")} value={formatDayAndTime(entry.occurredAt, language)} />
        {address && (
          <DetailRow
            label={t(outgoing ? "activity.detail.to" : "activity.detail.from")}
            value={
              <button onClick={copyAddress} aria-label={t("activity.detail.copyAddress")} className="inline-flex items-center gap-1.5 active:opacity-70">
                {copied ? t("common.copied") : truncateAddress(address)}
                {copied ? <Check size={14} className="text-primary" aria-hidden /> : <Copy size={14} className="text-text-secondary" aria-hidden />}
              </button>
            }
          />
        )}
        {amounts.cost && (
          <>
            {(self || amounts.costShows) && (
              <DetailRow
                label={t(self ? "activity.detail.amountMoved" : outgoing ? "activity.detail.amountSent" : "activity.detail.amountReceived")}
                value={amounts.moved}
              />
            )}
            <DetailRow label={t("activity.detail.networkCost")} value={amounts.cost} />
          </>
        )}
        {balance !== undefined && (
          <DetailRow
            label={t("activity.detail.balanceAfter")}
            value={balanceHidden ? HIDDEN_AMOUNT : balance}
          />
        )}
      </Card>

      {explorer && (
        <a
          href={explorer}
          target="_blank"
          rel="noopener noreferrer"
          style={typography.label3}
          className="mt-6 inline-flex items-center justify-center gap-1.5 self-center text-primary active:opacity-70"
        >
          {t("activity.detail.viewReceipt")}
          <ExternalLink size={14} aria-hidden />
        </a>
      )}
    </Screen>
  );
}
