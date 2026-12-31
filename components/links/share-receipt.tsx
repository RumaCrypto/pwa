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

  const failed = image === "failed";
  const tap = async () => {
    if (failed) return setAttempt(attempt + 1);
    if (!image || (await shareReceipt(image)) !== "downloaded") return;
    clearTimeout(savedTimer.current);
    setSaved(true);
    savedTimer.current = setTimeout(() => setSaved(false), SAVED_MS);
  };
  const progress = !image ? t("receipt.preparing") : saved ? t("receipt.saved") : null;

  return (
    <>
      {failed && (
        <p role="alert" style={typography.body4} className="text-center text-balance text-text-tertiary">
          {t("receipt.failed")}
        </p>
      )}
      {/* Always the same button, and never `disabled`: both would lose the focus after a retry. */}
      <Button onClick={tap} aria-disabled={!image} className={image ? undefined : "opacity-50"}>
        {!failed && <Share2 size={18} aria-hidden />}
        {failed ? t("links.own.retry") : (progress ?? t("receipt.share"))}
      </Button>
      <p role="status" className="sr-only">
        {progress}
      </p>
    </>
  );
}
