"use client";

import { useEffect, useRef, useState } from "react";
import { Share2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { typography } from "@/constants/typography";
import { useI18n } from "@/lib/i18n/i18n-context";
import { within } from "@/lib/links/deadline";
import { drawReceipt } from "@/lib/receipt/draw";
import type { ReceiptData } from "@/lib/receipt/receipt";
import { shareReceipt } from "@/lib/receipt/share";

const DRAW_MS = 15_000;
const SAVED_MS = 2_000;

/** Shares the receipt's image. It is made as soon as this shows: iOS only opens its menu right at the tap. */
export function ShareReceipt({ data }: { data: ReceiptData }) {
  const { t, language } = useI18n();
  const [image, setImage] = useState<Blob | "failed" | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [saved, setSaved] = useState(false);
  const savedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    let active = true;
    within(DRAW_MS, drawReceipt(data, { t, language, origin: window.location.origin })).then(
      (blob) => active && setImage(blob),
      (error) => {
        if (!active) return;
        console.error("Could not draw the receipt", error);
        setImage("failed");
      },
    );
    return () => {
      active = false;
      setImage(null);
    };
  }, [data, t, language, attempt]);
  useEffect(() => () => clearTimeout(savedTimer.current), []);

  if (image === "failed") {
    return (
      <>
        <p role="alert" style={typography.body4} className="text-center text-balance text-text-tertiary">
          {t("receipt.failed")}
        </p>
        <Button onClick={() => setAttempt(attempt + 1)}>{t("links.own.retry")}</Button>
      </>
    );
  }

  const share = async () => {
    if (!image || (await shareReceipt(image)) !== "downloaded") return;
    clearTimeout(savedTimer.current);
    setSaved(true);
    savedTimer.current = setTimeout(() => setSaved(false), SAVED_MS);
  };

  return (
    <Button onClick={share} disabled={!image}>
      <Share2 size={18} aria-hidden />
      <span aria-live="polite">{t(!image ? "receipt.preparing" : saved ? "receipt.saved" : "receipt.share")}</span>
    </Button>
  );
}
