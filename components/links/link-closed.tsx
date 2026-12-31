"use client";

import { Ban, CircleCheck, CircleSlash, ClockAlert, SearchX, TriangleAlert, UserCheck, WifiOff, type LucideIcon } from "lucide-react";

import { LinkMessage } from "@/components/links/link-message";
import { ReportLink } from "@/components/links/report-link";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { DetailRow } from "@/components/ui/detail-row";
import { openSupport } from "@/constants/support";
import { formatDayAndTime } from "@/lib/datetime";
import { useI18n } from "@/lib/i18n/i18n-context";
import { formatLinkAmount } from "@/lib/links/rules";
import type { SendNotice } from "@/lib/links/link-session";
import type { LinkScreen } from "@/lib/links/screen-state";

type ClosedScreen = Extract<
  LinkScreen,
  { kind: "completed" | "expired" | "cancelled" | "missing" | "disabled" | "blocked" | "tampered" | "unreachable" }
>;

interface LinkClosedProps {
  id: string;
  screen: ClosedScreen;
  /** Whether it is the person's own link. */
  own: boolean;
  /** What happened to a send just tried. */
  notice: { kind: SendNotice["kind"]; text: string } | null;
  onHome: () => void;
  onAgain: () => void;
  onRetry: () => void;
}

const ICONS: Record<ClosedScreen["kind"], LucideIcon> = {
  completed: CircleCheck,
  expired: ClockAlert,
  cancelled: Ban,
  missing: SearchX,
  disabled: CircleSlash,
  blocked: CircleSlash,
  tampered: TriangleAlert,
  unreachable: WifiOff,
};

/** A link nobody can send to. Never shows an address or a send button. */
export function LinkClosed({ id, screen, own, notice, onHome, onAgain, onRetry }: LinkClosedProps) {
  const { t, language } = useI18n();
  const { kind } = screen;
  const home = <Button onClick={onHome}>{t("links.goHome")}</Button>;
  const report = <ReportLink id={id} className="-mb-4 mt-2" />;

  const tried = notice && (
    <div role="alert">
      <Callout tone="warning" className="text-center text-balance">
        {notice.text}
      </Callout>
    </div>
  );

  if (kind === "completed") {
    // Otherwise whoever just tapped "Enviar" would take it for their own.
    const byOther = notice?.kind === "byOther";
    return (
      <LinkMessage
        icon={byOther ? UserCheck : ICONS.completed}
        title={t(byOther ? "links.byOther" : "links.completed")}
        hint={byOther && t("links.byOtherHint")}
        footer={<>{home}{report}</>}
      >
        <div className="divide-y divide-border-light border-y border-border-light">
          <DetailRow label={t("links.to")} value={<span className="wrap-anywhere">{screen.name}</span>} />
          <DetailRow label={t("send.success.amount")} value={formatLinkAmount(screen.units, language)} />
          <DetailRow label={t("activity.detail.date")} value={formatDayAndTime(new Date(screen.completedAt), language)} />
        </div>
      </LinkMessage>
    );
  }

  if (kind === "expired" || kind === "cancelled") {
    const { name } = screen;
    const title = kind === "expired" ? t("links.expired") : own ? t("links.owner.cancelled") : t("links.cancelled", { name });
    const hint = own ? t("links.owner.newHint") : kind === "expired" ? t("links.expiredHint", { name }) : undefined;
    return (
      <LinkMessage
        icon={ICONS[kind]}
        title={title}
        hint={hint}
        footer={own ? <Button onClick={onAgain}>{t("links.ready.again")}</Button> : <>{home}{report}</>}
      >
        {tried}
      </LinkMessage>
    );
  }

  switch (kind) {
    case "missing":
      return <LinkMessage icon={ICONS.missing} title={t("links.missing")} hint={t("links.missingHint")} footer={home}>{tried}</LinkMessage>;
    case "disabled":
      return <LinkMessage icon={ICONS.disabled} title={t("links.error.disabled")} footer={home}>{tried}</LinkMessage>;
    case "blocked":
      return <LinkMessage icon={ICONS.blocked} title={t("links.own.blocked")} footer={<Button onClick={openSupport}>{t("links.support")}</Button>}>{tried}</LinkMessage>;
    case "tampered":
      return <LinkMessage icon={ICONS.tampered} tone="danger" title={t("links.tampered")} footer={<ReportLink id={id} variant="button" />} />;
    case "unreachable":
      return (
        <LinkMessage
          icon={ICONS.unreachable}
          title={t(screen.sent === null ? "links.unreachable" : "links.unreachableSent")}
          // This device moved the money, so say so instead.
          hint={typeof screen.sent === "number" && t("links.completed")}
          footer={<Button onClick={onRetry}>{t("links.own.retry")}</Button>}
        />
      );
  }
}
