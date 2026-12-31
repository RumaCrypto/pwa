"use client";

import { useEffect, useRef, useState } from "react";
import { Copy, Share2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { QrCode } from "@/components/ui/qr-code";
import { Screen } from "@/components/ui/screen";
import { LinkHero } from "@/components/links/link-hero";
import { typography } from "@/constants/typography";
import { useI18n } from "@/lib/i18n/i18n-context";

interface LinkReadyProps {
  url: string;
  amount: string;
  showQr: boolean;
  onBack: () => void;
}

/** A link already made: for its QR, or when the share menu didn't open by itself. */
export function LinkReady({ url, amount, showQr, onBack }: LinkReadyProps) {
  const { t } = useI18n();
  const [copy, setCopy] = useState<"idle" | "done" | "failed">("idle");
  const content = useRef<HTMLDivElement>(null);
  const canShare = typeof navigator.share === "function";

  // It replaces the form, so screen readers and scroll start here.
  useEffect(() => {
    window.scrollTo(0, 0);
    content.current?.focus();
  }, []);

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopy("done");
      setTimeout(() => setCopy("idle"), 2000);
    } catch {
      setCopy("failed");
    }
  };

  return (
    <Screen
      title={t("links.ready.title")}
      onBack={onBack}
      backLabel={t("common.back")}
      footer={
        <div className="flex flex-col gap-3">
          {canShare && (
            // Copying is still there if the menu fails again.
            <Button onClick={() => navigator.share({ url }).catch(() => {})}>
              <Share2 size={18} aria-hidden />
              {t("receive.share")}
            </Button>
          )}
          <Button variant={canShare ? "secondary" : "primary"} onClick={copyUrl}>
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
