"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { usePrivy } from "@privy-io/react-auth";
import { Check, ChevronDown, Copy, ExternalLink } from "lucide-react";
import type { Address } from "viem";

import { Screen } from "@/components/ui/screen";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { DetailRow } from "@/components/ui/detail-row";
import { AddContactSheet } from "@/components/contacts/add-contact-sheet";
import { ShareReceipt } from "@/components/links/share-receipt";
import { TxQrOption, useSendReceipt } from "@/components/send/send-receipt";
import { ActivityIcon, HIDDEN_AMOUNT, useActivityFormat, useActivityTitle, useCounterparty } from "@/components/activity/activity-row";
import { typography } from "@/constants/typography";

import { useI18n } from "@/lib/i18n/i18n-context";
import { useActivity, type ActivityEntry } from "@/lib/activity/activity";
import { isPersonWallet } from "@/lib/activity/counterparty";
import { balanceChange } from "@/lib/activity/entry-amounts";
import { formatUsdcExact } from "@/lib/activity/units";
import { LOCALES } from "@/lib/i18n/languages";
import { useBalanceHidden } from "@/lib/settings/home-card-settings";
import { formatDayAndTime } from "@/lib/datetime";
import { truncateAddress } from "@/lib/format";
import { baseTxUrl } from "@/lib/intents/explorers";
import { deviceStorage } from "@/lib/links/pending-send";
import { readReceipt } from "@/lib/receipt/store";
import { useContacts } from "@/lib/contacts/contacts-context";
import { useSend } from "@/lib/send/send-context";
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

  if (entry) return <Detail entry={entry} wallet={user?.wallet?.address as Address | undefined} onBack={goHome} />;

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

function Detail({ entry, wallet, onBack }: { entry: ActivityEntry; wallet: Address | undefined; onBack: () => void }) {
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
  const address = counterparty.type === "address" || counterparty.type === "contact" ? counterparty.address : null;
  const explorer = entry.hash ? baseTxUrl(entry.hash) : null;
  // Only what this device sent to a request link has one.
  const receipt = useMemo(() => (wallet && entry.hash ? readReceipt(deviceStorage(), wallet, entry.hash) : null), [wallet, entry.hash]);
  // A transfer to a Ruma account sent from this device: its hash is its order id. The chain already confirmed it.
  const { getOrder } = useSend();
  const { findContact } = useContacts();
  const order = useMemo(
    () => (!receipt && outgoing && entry.hash && entry.status === "delivered" ? getOrder(entry.hash) : undefined),
    [receipt, outgoing, entry.hash, entry.status, getOrder],
  );
  const sendReceipt = useSendReceipt(order, order && findContact(order.contactId));
  const canShare = Boolean(receipt || order);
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
      footer={
        (canShare || canSave) && (
          <div className="flex flex-col gap-3">
            {receipt && <ShareReceipt data={receipt} />}
            {sendReceipt.data && <ShareReceipt data={sendReceipt.data} />}
            {canSave && (
              <Button variant={canShare ? "secondary" : "primary"} onClick={() => setSaving(true)}>
                {t("activity.detail.saveContact")}
              </Button>
            )}
          </div>
        )
      }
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
          {amounts.headline}
        </p>
        {self ? (
          <p style={typography.body4} className="mt-1 text-text-secondary">
            {t("activity.detail.selfBalance")}
          </p>
        ) : (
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
        {(amounts.cost || self) && (
          <>
            <DetailRow
              label={t(self ? "activity.detail.amountMoved" : outgoing ? "activity.detail.amountSent" : "activity.detail.amountReceived")}
              value={amounts.moved}
            />
            {amounts.cost && <DetailRow label={t("activity.detail.networkCost")} value={amounts.cost} />}
          </>
        )}
        {entry.balanceAfter !== undefined && (
          <DetailRow
            label={t("activity.detail.balanceAfter")}
            value={balanceHidden ? HIDDEN_AMOUNT : money.balance(entry.balanceAfter)}
          />
        )}
      </Card>

      {entry.units !== undefined && (
        <ExactAmounts entry={entry} units={entry.units} self={self} outgoing={outgoing} balanceHidden={balanceHidden} />
      )}

      {sendReceipt.data && <TxQrOption {...sendReceipt} />}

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

/**
 * The amounts as the chain has them, all six decimals, folded away. Rows round
 * to the cent so the list adds up; this shows where a cent went.
 */
function ExactAmounts({
  entry,
  units,
  self,
  outgoing,
  balanceHidden,
}: {
  entry: ActivityEntry;
  units: bigint;
  self: boolean;
  outgoing: boolean;
  balanceHidden: boolean;
}) {
  const { t, language } = useI18n();
  const [open, setOpen] = useState(false);
  const usdc = (value: bigint) => `${formatUsdcExact(value, LOCALES[language])} USDC`;
  const cost = entry.networkCost ?? 0n;
  const moved = units < 0n ? -units : units;
  const change = balanceChange({ ...entry, units });

  return (
    <div className="mt-4 flex flex-col">
      <button
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        style={typography.label3}
        className="inline-flex items-center gap-1 self-center px-3 py-2 text-text-secondary active:opacity-70"
      >
        {t(open ? "activity.detail.hideExact" : "activity.detail.showExact")}
        <ChevronDown size={14} aria-hidden className={open ? "rotate-180" : undefined} />
      </button>
      {open && (
        <Card className="mt-2 px-4 py-2">
          <DetailRow
            label={t(self ? "activity.detail.amountMoved" : outgoing ? "activity.detail.amountSent" : "activity.detail.amountReceived")}
            value={usdc(moved)}
          />
          {cost > 0n && <DetailRow label={t("activity.detail.networkCost")} value={usdc(cost)} />}
          <DetailRow label={t("activity.detail.balanceChange")} value={`${change > 0n ? "+" : ""}${usdc(change)}`} />
          {entry.balanceAfter !== undefined && (
            <DetailRow
              label={t("activity.detail.balanceAfter")}
              value={balanceHidden ? HIDDEN_AMOUNT : usdc(entry.balanceAfter)}
            />
          )}
        </Card>
      )}
    </div>
  );
}
