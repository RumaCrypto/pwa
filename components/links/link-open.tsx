"use client";

import { useState } from "react";
import { CircleCheck } from "lucide-react";

import { AddressText } from "@/components/cashflow/address-text";
import { LinkHero, LinkNote } from "@/components/links/link-hero";
import { ReportLink } from "@/components/links/report-link";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { DetailRow } from "@/components/ui/detail-row";
import { Screen } from "@/components/ui/screen";
import { typography } from "@/constants/typography";
import { useLocalAmount } from "@/hooks/use-local-amount";
import { findRumaContact } from "@/lib/contacts/contacts";
import { useContacts } from "@/lib/contacts/contacts-context";
import { useI18n } from "@/lib/i18n/i18n-context";
import { formatLinkAmount } from "@/lib/links/rules";
import { displayCents, type LinkScreen } from "@/lib/links/screen-state";

interface LinkOpenProps {
  id: string;
  screen: Extract<LinkScreen, { kind: "guest" | "ready" | "short" }>;
  /** Null without a session. */
  balance: bigint | null;
  sending: boolean;
  /** Finding out whether someone else just completed it. */
  checking?: boolean;
  /** Why the last try sent nothing. `add`: more balance would fix it. */
  notice: { text: string; add: boolean } | null;
  onSend: () => void;
  onAdd: () => void;
  onContinue: () => void;
}

const revealed = (element: HTMLElement | null) => element?.scrollIntoView({ block: "center" });

/** Who asks, how much, what for, and one button. */
export function LinkOpen({ id, screen, balance, sending, checking = false, notice, onSend, onAdd, onContinue }: LinkOpenProps) {
  const { t, language } = useI18n();
  const { contacts } = useContacts();
  const { link } = screen;
  const contact = findRumaContact(contacts, link.address);
  const name = contact?.name ?? link.name;
  const amount = formatLinkAmount(BigInt(link.units), language);
  const local = useLocalAmount(BigInt(link.units));
  const [showAccount, setShowAccount] = useState(false);
  const above = (units: bigint) => formatLinkAmount(displayCents(units, "up"), language);

  return (
    <Screen
      className="pb-4!"
      footer={
        <>
          {notice && (
            <p role="alert" style={typography.body3} className="mb-3 text-center text-balance text-danger">
              {notice.text}
            </p>
          )}
          {screen.kind === "ready" && (
            // Side by side: stacked, they would cover the identity notice on short phones.
            <div className="flex gap-3">
              <Button variant={notice?.add ? "secondary" : "primary"} onClick={onSend} disabled={sending || checking}>
                <span aria-live="polite">
                  {sending ? t("withdrawFlow.wallet.sending") : checking ? t("links.checking") : t("links.send", { amount })}
                </span>
              </Button>
              {notice?.add && <Button onClick={onAdd}>{t("home.card.add")}</Button>}
            </div>
          )}
          {screen.kind === "short" && (
            <>
              <p style={typography.label2} className="mb-3 text-center">
                {t("links.short", { amount: above(screen.missing) })}
              </p>
              <Button onClick={onAdd}>{t("links.add", { amount: above(screen.suggested) })}</Button>
            </>
          )}
          {screen.kind === "guest" && (
            <>
              <p style={typography.body3} className="mb-3 text-center text-balance text-text-tertiary">
                {t("links.guest")}
              </p>
              <Button onClick={onContinue}>{t("links.continue")}</Button>
            </>
          )}
          <ReportLink id={id} className="-mb-4 mt-2" />
        </>
      }
    >
      <LinkHero shape="top" avatarName={name} label={t("links.asks", { name })} amount={amount}>
        {link.note && <LinkNote note={link.note} />}
      </LinkHero>

      <div className="mt-3 divide-y divide-border-light border-border-light not-empty:border-b">
        {local && <DetailRow label={t("links.local")} value={local} />}
        {balance !== null && <DetailRow label={t("home.balance.label")} value={formatLinkAmount(displayCents(balance, "down"), language)} />}
      </div>

      {contact ? (
        <p style={typography.label2} className="mt-5 flex items-center gap-2 rounded-2xl bg-primary-light px-4 py-4 text-primary-dark">
          <CircleCheck size={20} className="shrink-0 text-primary" aria-hidden />
          {t("links.inContacts")}
        </p>
      ) : (
        <Callout title={t("links.know", { name })} className="mt-5 wrap-anywhere">
          {t("links.identity", { name })}
        </Callout>
      )}

      {showAccount ? (
        // Brought into view: on short phones it opens behind the buttons.
        <div ref={revealed} className="mt-4 wrap-anywhere">
          <p style={typography.body4} className="mb-1 text-text-tertiary">
            {t("links.account")}
          </p>
          <AddressText address={link.address} />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setShowAccount(true)}
          style={typography.label3}
          className="mt-1 min-h-11 self-start text-left text-primary wrap-anywhere active:opacity-70"
        >
          {t("links.viewAccount", { name })}
        </button>
      )}
    </Screen>
  );
}
