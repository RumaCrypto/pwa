"use client";

import { useState } from "react";
import { Share2 } from "lucide-react";

import { LinkHero } from "@/components/links/link-hero";
import { LinkResult } from "@/components/links/link-result";
import { RumiDuoSticker } from "@/components/onboarding/stickers";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { DetailRow } from "@/components/ui/detail-row";
import { Screen } from "@/components/ui/screen";
import { Sheet } from "@/components/ui/sheet";
import { typography } from "@/constants/typography";
import { useCopy } from "@/hooks/use-copy";
import { formatDayAndTime } from "@/lib/datetime";
import { useI18n } from "@/lib/i18n/i18n-context";
import { formatLinkAmount } from "@/lib/links/rules";
import type { OpenLink } from "@/lib/links/screen-state";
import { canShare, shareUrl } from "@/lib/links/share";

interface LinkOwnerProps {
  link: OpenLink;
  url: string;
  /** False when the link is still open. */
  onCancel: () => Promise<boolean>;
  onBack: () => void;
}

/** The person's own link while it is open. */
export function LinkOwner({ link, url, onCancel, onBack }: LinkOwnerProps) {
  const { t, language } = useI18n();
  const { state: copied, copy } = useCopy();
  const [asking, setAsking] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [failed, setFailed] = useState(false);
  const shares = canShare();

  const share = async () => {
    if ((await shareUrl(url)) === "blocked") await copy(url);
  };

  const cancel = async () => {
    setCancelling(true);
    setFailed(false);
    // Once cancelled, another screen takes over.
    if (await onCancel()) return;
    setCancelling(false);
    setFailed(true);
  };

  const close = () => {
    if (cancelling) return;
    setAsking(false);
    setFailed(false);
  };

  return (
    <Screen
      title={t("links.owner.title")}
      onBack={onBack}
      backLabel={t("common.back")}
      footer={
        <div className="flex flex-col gap-3">
          <Button onClick={share}>
            {shares && <Share2 size={18} aria-hidden />}
            <span aria-live="polite">{copied === "done" ? t("receive.copied") : t(shares ? "receive.share" : "receive.copy")}</span>
          </Button>
          <Button variant="secondary" onClick={() => setAsking(true)}>
            {t("links.cancel")}
          </Button>
        </div>
      }
    >
      <LinkHero label={t("links.owner.asked")} amount={formatLinkAmount(BigInt(link.units), language)} />

      <div className="mt-3 divide-y divide-border-light border-b border-border-light">
        <DetailRow label={t("activity.detail.status")} value={t(link.pending ? "links.own.confirming" : "links.owner.open")} />
        <DetailRow label={t("card.expires")} value={formatDayAndTime(new Date(link.expiresAt), language)} />
        {link.note && <DetailRow label={t("links.note")} value={<span className="wrap-anywhere">{link.note}</span>} />}
        <DetailRow label={t("links.seenAs")} value={<span className="wrap-anywhere">{link.name}</span>} />
      </div>

      <Callout className="mt-5">{t("links.publicAccount")}</Callout>
      {copied === "failed" && (
        <div role="alert" className="mt-5 text-center">
          <p style={typography.body4} className="text-danger">
            {t("links.ready.copyFailed")}
          </p>
          <p style={typography.body5} className="mt-1 select-all break-all text-primary">
            {url}
          </p>
        </div>
      )}

      <Sheet
        open={asking}
        onClose={close}
        title={t("links.cancelTitle")}
        closeLabel={t("links.keep")}
        footer={
          <div className="flex flex-col gap-3">
            {failed && (
              <p role="alert" style={typography.body3} className="text-center text-danger">
                {t("links.cancelFailed")}
              </p>
            )}
            <Button variant="black" onClick={cancel} disabled={cancelling}>
              {t(cancelling ? "links.cancelling" : "links.cancel")}
            </Button>
            <Button variant="secondary" onClick={close} disabled={cancelling}>
              {t("links.keep")}
            </Button>
          </div>
        }
      >
        <p style={typography.body1}>{t("links.cancelBody")}</p>
        <p style={typography.body3} className="mt-2 text-text-tertiary">
          {t("links.cancelWarning")}
        </p>
      </Sheet>
    </Screen>
  );
}

interface LinkOwnerPaidProps {
  units: bigint;
  /** In ms. */
  completedAt: number;
  onHome: () => void;
  onAgain: () => void;
}

/** The money they asked for arrived. */
export function LinkOwnerPaid({ units, completedAt, onHome, onAgain }: LinkOwnerPaidProps) {
  const { t, language } = useI18n();
  return (
    <LinkResult
      sticker={<RumiDuoSticker className="h-full w-auto max-w-full" />}
      title={t("links.owner.received")}
      amount={formatLinkAmount(units, language)}
      rows={<DetailRow label={t("activity.detail.date")} value={formatDayAndTime(new Date(completedAt), language)} />}
      footer={
        <div className="flex flex-col gap-3">
          <Button onClick={onHome}>{t("links.goHome")}</Button>
          <Button variant="secondary" onClick={onAgain}>
            {t("links.ready.again")}
          </Button>
        </div>
      }
    />
  );
}
