"use client";

import { useState } from "react";
import clsx from "clsx";

import { Button } from "@/components/ui/button";
import { typography } from "@/constants/typography";
import { openSupport } from "@/constants/support";
import { useI18n } from "@/lib/i18n/i18n-context";

interface ReportLinkProps {
  id: string;
  /** "button" when reporting is the main thing to do. */
  variant?: "text" | "button";
  className?: string;
}

/** Opens support with the link's id copied. */
export function ReportLink({ id, variant = "text", className }: ReportLinkProps) {
  const { t } = useI18n();
  const [copied, setCopied] = useState<boolean | null>(null);

  const report = async () => {
    // Both within the tap: waiting for the copy would block the new tab.
    const copying = (async () => navigator.clipboard.writeText(id))();
    openSupport();
    setCopied(await copying.then(() => true, () => false));
  };

  return (
    <div className={clsx("flex flex-col items-center text-center", className)}>
      {variant === "button" ? (
        <Button onClick={report}>{t("links.report")}</Button>
      ) : (
        <button type="button" onClick={report} style={typography.body3} className="min-h-11 px-4 text-text-tertiary active:opacity-70">
          {t("links.report")}
        </button>
      )}
      <p aria-live="polite" style={typography.body5} className={clsx("text-text-tertiary", variant === "button" && copied !== null && "mt-3")}>
        {copied === true && t("links.reportCopied")}
        {copied === false && (
          <>
            {t("links.reportCode")} <span className="block select-all font-semibold">{id}</span>
          </>
        )}
      </p>
    </div>
  );
}
