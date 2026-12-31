"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Copy, Share2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { QrCode } from "@/components/ui/qr-code";
import { Screen } from "@/components/ui/screen";
import { LinkHero } from "@/components/links/link-hero";
import { useLinkStatus } from "@/components/links/own-links";
import { typography } from "@/constants/typography";
import { useAutoRefresh } from "@/hooks/use-auto-refresh";
import { useI18n } from "@/lib/i18n/i18n-context";
import { closedLink, type ClosedLink } from "@/lib/links/ask";
import type { LinkApi } from "@/lib/links/client";
import { canShare, shareUrl } from "@/lib/links/share";

const CHECK_MS = 10_000;

interface LinkReadyProps {
  api: LinkApi;
  id: string;
  url: string;
  amount: string;
  showQr: boolean;
  /** The link is no longer open, so it must not be offered again. */
  onClosed: (id: string) => void;
  onBack: () => void;
}

/** A link already made: for its QR, or when the share menu didn't open by itself. */
export function LinkReady({ api, id, url, amount, showQr, onClosed, onBack }: LinkReadyProps) {
  const { t } = useI18n();
  const statusOf = useLinkStatus();
  const [closed, setClosed] = useState<ClosedLink | null>(null);
  const [copy, setCopy] = useState<"idle" | "done" | "failed">("idle");
  const content = useRef<HTMLDivElement>(null);
  const shares = canShare();

  // Runs again when the link closes: the buttons that had the focus are gone.
  useEffect(() => {
    window.scrollTo(0, 0);
    content.current?.focus();
  }, [closed?.status]);

  const check = useCallback(async () => {
    const link = await closedLink(api, id);
    if (!link) return;
    onClosed(id);
    setClosed(link);
  }, [api, id, onClosed]);
  useEffect(() => {
    check();
  }, [check]);
  useAutoRefresh(check, check, CHECK_MS);

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopy("done");
      setTimeout(() => setCopy("idle"), 2000);
    } catch {
      setCopy("failed");
    }
  };

  if (closed) {
    return (
      <Screen
        title={t("links.title")}
        onBack={onBack}
        backLabel={t("common.back")}
        footer={<Button onClick={onBack}>{t("links.ready.again")}</Button>}
      >
        <div ref={content} tabIndex={-1} className="outline-none">
          <LinkHero label={statusOf(closed)} amount={amount} />
        </div>
      </Screen>
    );
  }

  return (
    <Screen
      title={t("links.ready.title")}
      onBack={onBack}
      backLabel={t("common.back")}
      footer={
        <div className="flex flex-col gap-3">
          {shares && (
            // Copying is still there if the menu fails again.
            <Button onClick={() => shareUrl(url)}>
              <Share2 size={18} aria-hidden />
              {t("receive.share")}
            </Button>
          )}
          <Button variant={shares ? "secondary" : "primary"} onClick={copyUrl}>
            <Copy size={18} aria-hidden />
            <span aria-live="polite">{copy === "done" ? t("receive.copied") : t("receive.copy")}</span>
          </Button>
        </div>
      }
    >
      <div ref={content} tabIndex={-1} className="flex flex-col outline-none">
        <LinkHero label={t("links.youAsk")} amount={amount} />
        {showQr && (
          <>
            <div className="mt-6 flex justify-center">
              <QrCode value={url} size={220} label={t("links.ready.qrLabel")} />
            </div>
            <p style={typography.body3} className="mt-3 text-center text-text-tertiary">
              {t("links.ready.qrHint")}
            </p>
          </>
        )}
        <p style={typography.body5} className="mt-6 select-all break-all text-center text-primary">
          {url}
        </p>
        <p style={typography.body4} className="mt-2 text-center text-text-tertiary">
          {t("links.ready.hint")}
        </p>
        {copy === "failed" && (
          <p role="alert" style={typography.body4} className="mt-3 text-center text-danger">
            {t("links.ready.copyFailed")}
          </p>
        )}
      </div>
    </Screen>
  );
}
