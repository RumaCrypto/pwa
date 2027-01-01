"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { usePrivy } from "@privy-io/react-auth";
import { ArrowDownToLine, ArrowRight, Check, Copy, Plus, QrCode, Settings } from "lucide-react";
import clsx from "clsx";

import { Button } from "@/components/ui/button";
import { Screen } from "@/components/ui/screen";
import { PaymentCard } from "@/components/ui/payment-card";
import { Carousel } from "@/components/ui/carousel";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Avatar } from "@/components/ui/avatar";
import { PullIndicator } from "@/components/ui/pull-indicator";
import { typography } from "@/constants/typography";

import { useI18n } from "@/lib/i18n/i18n-context";
import { useUsdcBalance } from "@/hooks/use-usdc-balance";
import { usePullToRefresh } from "@/hooks/use-pull-to-refresh";
import { useAutoRefresh } from "@/hooks/use-auto-refresh";
import { useConverted, useMoney } from "@/lib/money/money-context";
import { fromDecimalString, fromMinor } from "@/lib/money/money";
import { useContacts } from "@/lib/contacts/contacts-context";
import { displayName, type Contact } from "@/lib/contacts/contacts";
import { AddContactSheet } from "@/components/contacts/add-contact-sheet";
import { useSend } from "@/lib/send/send-context";
import { useActivity } from "@/lib/activity/activity";
import { BALANCE_POLL_MS, shouldRefetchActivity } from "@/lib/activity/refresh";
import { ActivityRow, useActivityFormat } from "@/components/activity/activity-row";
import { useLimits } from "@/lib/limits/limits-context";
import { MAX_LEVEL } from "@/lib/limits/limits";
import { FLAGS, payQrAvailable } from "@/lib/flags";
import { useResidency } from "@/lib/settings/residency-context";
import { truncateAddress } from "@/lib/format";
import { useUsername } from "@/lib/settings/use-username";
import { emailName } from "@/lib/settings/username";
import { NameSheet } from "@/components/settings/name-sheet";
import { OwnWalletBanner } from "@/components/cashflow/own-wallet-banner";
import { OpenRequestsRow } from "@/components/links/open-requests-row";
import { PendingLinkBanner } from "@/components/links/pending-link-banner";
import { BalanceCard } from "@/components/home/balance-card";
import { useBalanceHidden, useCardBackground } from "@/lib/settings/home-card-settings";

export default function HomePage() {
  const router = useRouter();
  const { country: residency } = useResidency();
  const { t } = useI18n();
  const { ready, authenticated, user } = usePrivy();
  const address = user?.wallet?.address;
  const { displayName: ownName, username, email, setUsername } = useUsername();
  const [editingName, setEditingName] = useState(false);

  const { balance, units: balanceUnits, loading: balanceLoading, refetch: refetchBalance } = useUsdcBalance(address);
  const { format, formatParts } = useMoney();
  const usdBalance = balance ? fromDecimalString(balance, "USD") : fromMinor(0n, "USD");
  const { money: localBalance, loading: rateLoading } = useConverted(usdBalance);

  const { entries, refetch: refetchActivity, hasMore, loadingMore, loadMore } = useActivity(address);
  const activityMoney = useActivityFormat();
  const refresh = useCallback(() => Promise.all([refetchBalance(), refetchActivity()]), [refetchBalance, refetchActivity]);
  const { pull, refreshing } = usePullToRefresh(refresh);

  // Polls the balance; the activity list follows only when it may be out of date.
  const lastUnits = useRef<bigint | null>(null);
  const listBalance = useRef<bigint | undefined>(undefined);
  useEffect(() => {
    lastUnits.current = balanceUnits;
  }, [balanceUnits]);
  useEffect(() => {
    listBalance.current = entries ? (entries.length === 0 ? 0n : entries[0].balanceAfter) : undefined;
  }, [entries]);
  const pollBalance = useCallback(async () => {
    const previous = lastUnits.current;
    const current = await refetchBalance();
    if (shouldRefetchActivity({ previous, current, listBalance: listBalance.current })) await refetchActivity();
  }, [refetchBalance, refetchActivity]);
  useAutoRefresh(pollBalance, refresh, BALANCE_POLL_MS);
  const { contacts } = useContacts();
  const { limits } = useLimits();
  // A dash, not a guessed default, until the contract has answered.
  const sendLimit = limits ? format(limits.sell) : "-";
  const limitLevel = limits?.level ?? "-";
  const { setContactId } = useSend();
  const [addingContact, setAddingContact] = useState(false);
  const [addressCopied, setAddressCopied] = useState(false);
  const { background } = useCardBackground();
  const [balanceHidden, setBalanceHidden] = useBalanceHidden();

  const sendToContact = (contact: Contact) => {
    setContactId(contact.id);
    router.push("/send/amount");
  };

  const copyAddress = async () => {
    if (!address) return;
    await navigator.clipboard.writeText(address);
    setAddressCopied(true);
    setTimeout(() => setAddressCopied(false), 2000);
  };

  useEffect(() => {
    if (ready && !authenticated) router.replace("/onboarding");
  }, [ready, authenticated, router]);

  if (!ready || !authenticated) return null;

  const pending = balanceLoading || rateLoading;
  // Nothing in and nothing moved yet: point them at adding money first.
  const isNew = !pending && usdBalance.amount === 0n && entries?.length === 0;

  return (
    <Screen
      footer={
        <Button onClick={() => router.push("/send")} className="flex items-center justify-center gap-2 shadow-[0_8px_24px_rgba(0,87,255,0.3)]">
          <ArrowRight size={20} aria-hidden />
          {t("home.sendMoney")}
        </Button>
      }
    >
      <PullIndicator pull={pull} refreshing={refreshing} label={t("common.refreshing")} />

      <header className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col items-start gap-1">
          {/* The name is only a label; tapping always copies the full address, which is what people paste elsewhere. */}
          <button
            onClick={copyAddress}
            disabled={!address}
            aria-label={address ? t("home.copyAddress") : undefined}
            className="min-w-0 max-w-full active:opacity-70"
          >
            <Badge className="max-w-full gap-2 py-1.5 pl-1.5 pr-3">
              <span className="h-5 w-5 shrink-0 rounded-full bg-primary" />
              <span className="flex min-w-0 flex-col items-start text-left leading-tight">
                {/* A chosen name or the email takes the label's place; without one, say what the address is. */}
                {ownName ? (
                  <span className="max-w-full truncate">{ownName}</span>
                ) : (
                  <span className="text-xs">{t("tabs.home.address")}:</span>
                )}
                <span style={ownName ? typography.label5 : undefined} className={clsx("max-w-full truncate", ownName && "text-text-secondary")}>
                  {addressCopied
                    ? t("common.copied")
                    : address
                      ? truncateAddress(address)
                      : t("tabs.home.greeting")}
                </span>
              </span>
              {address &&
                (addressCopied ? (
                  <Check size={14} className="shrink-0 text-primary" aria-hidden />
                ) : (
                  <Copy size={14} className="shrink-0 text-text-secondary" aria-hidden />
                ))}
            </Badge>
          </button>
          {/* Passkey sign-ups have no email to borrow a name from, so invite them to set one here. */}
          {!ownName && address && (
            <button onClick={() => setEditingName(true)} style={typography.label5} className="pl-1 text-primary active:opacity-70">
              {t("home.addName")}
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
          <button
            onClick={() => router.push("/qr")}
            style={typography.label4}
            className="flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-full border border-border-light bg-white px-2.5 text-text active:opacity-70 max-[359px]:w-8 max-[359px]:px-0"
          >
            <QrCode size={16} aria-hidden />
            {/* Only the icon on the narrowest phones, to leave room for the name. */}
            <span className="max-[359px]:sr-only">{t("home.qr")}</span>
          </button>
          <button
            onClick={() => router.push("/help")}
            aria-label={t("tabs.help")}
            style={typography.label2}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border-light bg-white text-text active:opacity-70"
          >
            ?
          </button>
          <button
            onClick={() => router.push("/settings")}
            aria-label={t("settings")}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border-light bg-white text-text-secondary active:opacity-70"
          >
            <Settings size={16} />
          </button>
        </div>
      </header>

      <NameSheet
        open={editingName}
        onClose={() => setEditingName(false)}
        current={username}
        placeholder={emailName(email) ?? t("settings.usernamePlaceholder")}
        onSave={setUsername}
      />

      <Carousel className="mt-6">
        {[
          <BalanceCard
            key="balance"
            label={t("home.balance.label")}
            // Same conversion as the activity, so the card and the latest balance always match.
            amount={formatParts(balanceUnits !== null ? activityMoney.toDisplay(balanceUnits) : (localBalance ?? usdBalance))}
            pending={pending}
            hidden={balanceHidden}
            onToggleHidden={() => setBalanceHidden(!balanceHidden)}
            hideLabel={t("home.balance.hide")}
            showLabel={t("home.balance.show")}
            background={background}
            actions={{
              add: { label: t("home.card.add"), onClick: () => router.push("/add-money"), highlighted: isNew },
              withdraw: { label: t("home.card.withdraw"), onClick: () => router.push("/withdraw") },
              ask: FLAGS.requestLinks ? { label: t("links.ask"), onClick: () => router.push("/receive") } : undefined,
              pay: payQrAvailable(residency) ? { label: t("home.scanQr"), onClick: () => router.push("/pay") } : undefined,
            }}
          />,
          // The debit card joins the carousel once an issuer is connected.
          ...(FLAGS.card
            ? [
                <button key="card" onClick={() => router.push("/card")} className="block w-full text-left">
                  <PaymentCard last4="4417" kind={t("home.card.debit")} className="min-h-50.25" />
                </button>,
              ]
            : []),
        ]}
      </Carousel>

      <OwnWalletBanner />
      <PendingLinkBanner />
      <OpenRequestsRow />

      <SectionTitle className="mt-8">{t("home.sendTo")}</SectionTitle>
      <div className="-mx-6 flex gap-4 overflow-x-auto px-6 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <ContactButton label={t("home.sendTo.new")} onClick={() => setAddingContact(true)}>
          <span className="flex h-12 w-12 items-center justify-center rounded-full border border-dashed border-border-light text-text-secondary">
            <Plus size={18} />
          </span>
        </ContactButton>
        {contacts.map((contact) => (
          <ContactButton
            key={contact.id}
            label={displayName(contact)}
            onClick={() => sendToContact(contact)}
          >
            {/* Initials come from the first word of the name, so "Rosa Cedeño" is R, not RC. */}
            <Avatar name={displayName(contact)} />
          </ContactButton>
        ))}
      </div>

      <AddContactSheet open={addingContact} onClose={() => setAddingContact(false)} />

      <button onClick={() => router.push("/limits")} className="mt-6 block w-full text-left">
        <Card className="flex items-center gap-3 px-4 py-4">
          <div className="min-w-0 flex-1">
            <p style={typography.heading4}>
              {t("home.limit.title", { amount: sendLimit })}
            </p>
            <p style={typography.body4} className="mt-0.5 text-text-secondary">
              {t("home.limit.subtitle", { level: limitLevel, total: MAX_LEVEL })}
            </p>
          </div>
          <Badge variant="dark">{t("home.limit.action")}</Badge>
        </Card>
      </button>

      <SectionTitle className="mt-8">{t("home.activity.title")}</SectionTitle>
      {entries && entries.length > 0 ? (
        <>
          <Card divided>
            {entries.map((entry) => (
              <ActivityRow
                key={entry.id}
                entry={entry}
                money={activityMoney}
                onClick={entry.hash ? () => router.push(`/activity/${entry.id}`) : undefined}
              />
            ))}
          </Card>
          {hasMore && (
            <button
              onClick={loadMore}
              disabled={loadingMore}
              style={typography.label3}
              className="mt-4 self-center px-4 py-2 text-primary active:opacity-70 disabled:text-text-tertiary"
            >
              {loadingMore ? t("common.loading") : t("home.activity.loadMore")}
            </button>
          )}
        </>
      ) : entries ? (
        <div className="flex flex-col items-center px-6 py-8 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-primary-light text-primary">
            <ArrowDownToLine size={22} aria-hidden />
          </span>
          <p style={typography.heading4} className="mt-4">
            {t("home.activity.emptyTitle")}
          </p>
          <p style={typography.body3} className="mt-1 text-text-secondary">
            {t("home.activity.emptyBody")}
          </p>
        </div>
      ) : (
        <p style={typography.body3} className="text-text-secondary">
          {t("common.loading")}
        </p>
      )}
    </Screen>
  );
}

function SectionTitle({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <h2 style={typography.heading3} className={clsx("mb-3", className)}>
      {children}
    </h2>
  );
}

function ContactButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick?: () => void;
  children: React.ReactNode;
}) {
  return (
    <button onClick={onClick} className="flex w-16 shrink-0 flex-col items-center gap-1.5 active:opacity-70">
      {children}
      <span style={typography.body5} className="w-full truncate text-center text-text-tertiary">
        {label}
      </span>
    </button>
  );
}
