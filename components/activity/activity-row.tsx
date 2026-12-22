"use client";

import { ArrowDownLeft, ArrowUpRight, Globe, Landmark, Receipt, Store, Zap } from "lucide-react";
import clsx from "clsx";

import { ListRow } from "@/components/ui/list-row";
import { typography } from "@/constants/typography";
import { useI18n } from "@/lib/i18n/i18n-context";
import { useMoney } from "@/lib/money/money-context";
import { useContacts } from "@/lib/contacts/contacts-context";
import { displayName } from "@/lib/contacts/contacts";
import { formatDayAndTime } from "@/lib/datetime";
import { truncateAddress } from "@/lib/format";
import type { ActivityEntry } from "@/lib/activity/activity";
import { usdcUnitsToMoney } from "@/lib/activity/units";
import { classifyCounterparty, type Counterparty, type Service } from "@/lib/activity/counterparty";
import { useKnownAddresses } from "@/lib/activity/use-known-addresses";

/** What the balance shows while hidden. */
export const HIDDEN_AMOUNT = "••••";

const KIND_ICONS = { sent: ArrowUpRight, received: ArrowDownLeft, paid: Store } as const;
const SERVICE_ICONS: Record<Service, typeof Store> = {
  localCurrency: Landmark,
  rumaFee: Receipt,
  networkCost: Zap,
  otherNetwork: Globe,
};

export function useCounterparty(entry: ActivityEntry): Counterparty {
  const { contacts } = useContacts();
  const known = useKnownAddresses();
  return classifyCounterparty(entry.counterparty, entry.hash, contacts, known);
}

export function useActivityTitle(entry: ActivityEntry, counterparty: Counterparty): string {
  const { t } = useI18n();
  if (counterparty.type === "service") {
    const direction = entry.amount.amount < 0n ? "out" : "in";
    return t(`home.activity.service.${counterparty.service}.${direction}`);
  }
  const name =
    counterparty.type === "contact"
      ? displayName(counterparty.contact)
      : counterparty.type === "name"
        ? counterparty.name
        : truncateAddress(counterparty.address);
  return t(`home.activity.${entry.kind}`, { name });
}

export function ActivityIcon({ entry, counterparty, size = 16, className }: { entry: ActivityEntry; counterparty: Counterparty; size?: number; className?: string }) {
  const Icon = counterparty.type === "service" ? SERVICE_ICONS[counterparty.service] : KIND_ICONS[entry.kind];
  return (
    <span className={clsx("flex shrink-0 items-center justify-center rounded-full bg-primary-light text-primary-dark", className ?? "h-9 w-9")}>
      <Icon size={size} aria-hidden />
    </span>
  );
}

export function ActivityRow({ entry, balanceHidden, onClick }: { entry: ActivityEntry; balanceHidden: boolean; onClick?: () => void }) {
  const { t, language } = useI18n();
  const { format } = useMoney();
  const counterparty = useCounterparty(entry);
  const title = useActivityTitle(entry, counterparty);
  const outgoing = entry.amount.amount < 0n;

  return (
    <ListRow
      onClick={onClick}
      leading={<ActivityIcon entry={entry} counterparty={counterparty} />}
      title={title}
      subtitle={`${t(`home.activity.status.${entry.status}`)} · ${formatDayAndTime(entry.occurredAt, language)}`}
      trailing={
        <span className="flex shrink-0 flex-col items-end">
          <span style={{ ...typography.label2, fontWeight: 700 }} className={outgoing ? "text-text" : "text-success"}>
            {outgoing ? "" : "+"}
            {format(entry.amount)}
          </span>
          {entry.balanceAfter !== undefined && (
            <span style={typography.body5} className="mt-0.5 text-text-tertiary">
              {t("home.activity.balanceAfter", {
                amount: balanceHidden ? HIDDEN_AMOUNT : format(usdcUnitsToMoney(entry.balanceAfter)),
              })}
            </span>
          )}
        </span>
      }
    />
  );
}
