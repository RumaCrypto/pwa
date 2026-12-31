"use client";

import { useRouter } from "next/navigation";
import { X } from "lucide-react";

import { Avatar } from "@/components/ui/avatar";
import { Card } from "@/components/ui/card";
import { ListRow } from "@/components/ui/list-row";
import { findRumaContact } from "@/lib/contacts/contacts";
import { useContacts } from "@/lib/contacts/contacts-context";
import { FLAGS } from "@/lib/flags";
import { useI18n } from "@/lib/i18n/i18n-context";
import type { Reminder } from "@/lib/links/reminder";
import { formatLinkAmount } from "@/lib/links/rules";
import { useReminder } from "@/lib/links/use-reminder";

/** On home: the way back to a link left halfway. It only opens the link; it never sends. */
export function PendingLinkBanner() {
  // FLAGS is fixed at build time, so this never changes the hook order.
  if (!FLAGS.requestLinks) return null;
  return <Banner />;
}

function Banner() {
  const router = useRouter();
  const { reminder, dismiss } = useReminder();
  if (!reminder || typeof reminder === "string") return null;
  const { id } = reminder.pending;
  return <PendingLinkRow reminder={reminder} onOpen={() => router.push(`/p/${id}`)} onDismiss={() => dismiss(id)} />;
}

interface PendingLinkRowProps {
  reminder: Exclude<Reminder, string>;
  onOpen: () => void;
  onDismiss: () => void;
}

export function PendingLinkRow({ reminder: { kind, pending, address }, onOpen, onDismiss }: PendingLinkRowProps) {
  const { t, language } = useI18n();
  const { contacts } = useContacts();
  // The name this person knows them by, as on the link's page.
  const name = findRumaContact(contacts, address)?.name ?? pending.name;
  const amount = formatLinkAmount(BigInt(pending.units), language);
  const confirming = kind === "confirming";

  return (
    <Card className="mt-4 flex items-center">
      <ListRow
        compact
        chevron={confirming}
        className="min-w-0 flex-1"
        leading={<Avatar name={name} size="sm" />}
        title={<span className="wrap-anywhere">{confirming ? t("links.sendingTo", { name }) : t("links.pending", { name, amount })}</span>}
        subtitle={confirming ? t("links.own.confirming") : undefined}
        onClick={onOpen}
      />
      {/* While its money may be moving, there is nothing to dismiss. */}
      {!confirming && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={t("links.pendingClose")}
          className="flex h-11 w-11 shrink-0 items-center justify-center text-text-secondary active:opacity-70"
        >
          <X size={18} aria-hidden />
        </button>
      )}
    </Card>
  );
}
