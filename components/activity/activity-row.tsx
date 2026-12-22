"use client";

import { ArrowDownLeft, ArrowUpRight, Globe, Landmark, Receipt, Repeat, Store, Zap } from "lucide-react";
import clsx from "clsx";
import { usePrivy } from "@privy-io/react-auth";

import { ListRow } from "@/components/ui/list-row";
import { typography } from "@/constants/typography";
import { useI18n } from "@/lib/i18n/i18n-context";
import { useMoney } from "@/lib/money/money-context";
import { fromMinor, type Money } from "@/lib/money/money";
import { useRate } from "@/lib/money/rates";
import { useMemo } from "react";
import { useContacts } from "@/lib/contacts/contacts-context";
import { displayName } from "@/lib/contacts/contacts";
import { formatDayAndTime } from "@/lib/datetime";
import { truncateAddress } from "@/lib/format";
import type { ActivityEntry } from "@/lib/activity/activity";
import { usdcUnitsToCurrency, usdcUnitsToMoney } from "@/lib/activity/units";
import { balanceChange, entryAmounts } from "@/lib/activity/entry-amounts";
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
  const { user } = usePrivy();
  const known = useKnownAddresses(user?.wallet?.address);
  return classifyCounterparty(entry.counterparty, entry.hash, contacts, known);
}

export function useActivityTitle(entry: ActivityEntry, counterparty: Counterparty): string {
  const { t } = useI18n();
  if (counterparty.type === "service") {
    const direction = entry.amount.amount < 0n ? "out" : "in";
    return t(`home.activity.service.${counterparty.service}.${direction}`);
  }
  if (counterparty.type === "self") return t("home.activity.self");
  const name =
    counterparty.type === "contact"
      ? displayName(counterparty.contact)
      : counterparty.type === "name"
        ? counterparty.name
        : truncateAddress(counterparty.address);
  return t(`home.activity.${entry.kind}`, { name });
}

export function ActivityIcon({ entry, counterparty, size = 16, className }: { entry: ActivityEntry; counterparty: Counterparty; size?: number; className?: string }) {
  const Icon = counterparty.type === "service" ? SERVICE_ICONS[counterparty.service] : counterparty.type === "self" ? Repeat : KIND_ICONS[entry.kind];
  return (
    <span className={clsx("flex shrink-0 items-center justify-center rounded-full bg-primary-light text-primary-dark", className ?? "h-9 w-9")}>
      <Icon size={size} aria-hidden />
    </span>
  );
}

const abs = (n: bigint) => (n < 0n ? -n : n);

export interface ActivityFormat {
  /** A signed USDC amount; `signed` adds "+" to money in. */
  amount(units: bigint, options?: { signed?: boolean }): string;
  /** The real balance after each entry, by id. */
  balances(entries: ActivityEntry[]): Map<string, string>;
  /** USDC units as money in the display currency. */
  toDisplay(units: bigint): Money;
  /** An entry's signed total (gas included), what moved and the cost, adding up on screen. */
  entry(entry: ActivityEntry): { total: string; moved: string; cost: string | null; costShows: boolean };
}

/**
 * Amounts in the currency the home card uses, at today's rate, so a row,
 * its balance and the card all read the same. Dollars until the rate
 * arrives, as the card does. Call once per screen and pass it down: each
 * call fetches the rate.
 */
export function useActivityFormat(): ActivityFormat {
  const { t } = useI18n();
  const { format, displayCurrency } = useMoney();
  const { rate } = useRate("USD", displayCurrency);

  return useMemo(() => {
    const toDisplay = (units: bigint) =>
      rate === null ? usdcUnitsToMoney(units) : usdcUnitsToCurrency(units, rate, displayCurrency);
    /** `real` is what actually moved, so a tiny amount reads "less than" instead of 0. */
    const show = (shown: Money, real: bigint, signed: boolean) => {
      const negative = shown.amount < 0n || (shown.amount === 0n && real < 0n);
      const magnitude = { ...shown, amount: shown.amount < 0n ? -shown.amount : shown.amount };
      // Below the smallest coin, say so; the title already says which way it went.
      if (real !== 0n && magnitude.amount === 0n) {
        return t("home.activity.underCent", { amount: format(fromMinor(1n, shown.currency)) });
      }
      return `${negative ? "-" : signed ? "+" : ""}${format(magnitude)}`;
    };
    return {
      amount: (units, { signed = false } = {}) => show(toDisplay(units), units, signed),
      balances(entries) {
        // Each one real, as the chain has it; never derived from the rows, so rounding can't pile up.
        return new Map(
          entries.flatMap((e) => (e.balanceAfter === undefined ? [] : [[e.id, format(toDisplay(e.balanceAfter))] as const])),
        );
      },
      toDisplay,
      entry(entry) {
        const units = entryUnits(entry);
        const costUnits = entry.networkCost ?? 0n;
        const shown = entryAmounts({ ...entry, units }, toDisplay);
        return {
          // A move to yourself has no direction: no "+".
          total: show(shown.total, balanceChange({ ...entry, units }), !entry.self),
          // Unsigned: its label says which way it went.
          moved: show({ ...shown.moved, amount: abs(shown.moved.amount) }, abs(units), false),
          cost: costUnits > 0n ? show(shown.cost, costUnits, false) : null,
          // Under the smallest coin the breakdown would repeat the total.
          costShows: shown.cost.amount > 0n,
        };
      },
    };
  }, [t, format, rate, displayCurrency]);
}

/** Signed units of an entry: exact when known, else its rounded amount. */
export function entryUnits(entry: ActivityEntry): bigint {
  return entry.units ?? entry.amount.amount * 10_000n;
}

export function ActivityRow({
  entry,
  balance,
  balanceHidden,
  money,
  onClick,
}: {
  entry: ActivityEntry;
  /** From `ActivityFormat.balances`, so the list adds up. */
  balance: string | undefined;
  balanceHidden: boolean;
  money: ActivityFormat;
  onClick?: () => void;
}) {
  const { t, language } = useI18n();
  const counterparty = useCounterparty(entry);
  const title = useActivityTitle(entry, counterparty);
  const self = counterparty.type === "self";
  const outgoing = entry.kind === "sent" && !self;

  return (
    <ListRow
      onClick={onClick}
      leading={<ActivityIcon entry={entry} counterparty={counterparty} />}
      title={title}
      // Everything listed has landed; only say so when it hasn't.
      subtitle={
        entry.status === "delivered"
          ? formatDayAndTime(entry.occurredAt, language)
          : `${t(`home.activity.status.${entry.status}`)} · ${formatDayAndTime(entry.occurredAt, language)}`
      }
      trailing={
        <span className="flex shrink-0 flex-col items-end">
          <span style={{ ...typography.label2, fontWeight: 700 }} className={outgoing || self ? "text-text" : "text-success"}>
            {money.entry(entry).total}
          </span>
          {balance !== undefined && (
            <span style={typography.body5} className="mt-0.5 text-text-tertiary">
              {t("home.activity.balanceAfter", {
                amount: balanceHidden ? HIDDEN_AMOUNT : balance,
              })}
            </span>
          )}
        </span>
      }
    />
  );
}
