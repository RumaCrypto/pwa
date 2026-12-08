"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";

import { useI18n } from "@/lib/i18n/i18n-context";

/** The small copy icon that sits beside a displayed deposit address. */
export function CopyAddressButton({ address }: { address: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    await navigator.clipboard.writeText(address);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <button
      type="button"
      onClick={copy}
      aria-label={copied ? t("cashflow.receive.copied") : t("cashflow.receive.copy")}
      className="shrink-0 rounded-lg p-2 text-primary"
    >
      {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
    </button>
  );
}
