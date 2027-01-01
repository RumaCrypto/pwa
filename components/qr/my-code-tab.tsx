"use client";

import { useState } from "react";
import { usePrivy } from "@privy-io/react-auth";
import { Copy, Share2, X } from "lucide-react";

import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Keypad } from "@/components/ui/keypad";
import { QrCode } from "@/components/ui/qr-code";
import { typography } from "@/constants/typography";

import { truncateAddress } from "@/lib/format";
import { useI18n } from "@/lib/i18n/i18n-context";
import { LOCALES } from "@/lib/i18n/languages";
import { appendDecimal, appendDigit, backspace, formatDraft, toMoney } from "@/lib/money/amount-input";
import { toUsdcUnits } from "@/lib/fees/ramp-fee";
import { formatLinkAmount } from "@/lib/links/rules";
import { encodeFriendQr } from "@/lib/qr/friend-qr";

/** The user's USDC-on-Base QR for a friend to scan, with an optional amount. */
export function MyCodeTab() {
  const { t, language } = useI18n();
  const address = usePrivy().user?.wallet?.address;
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);

  if (!address) {
    return (
      <p style={typography.body3} className="text-text-secondary">
        {t("receive.noWallet")}
      </p>
    );
  }

  const amount = toMoney(draft, "USD");
  const payload = encodeFriendQr(address, amount);
  const locale = LOCALES[language];
  const separator = new Intl.NumberFormat(locale).formatToParts(1.1).find((p) => p.type === "decimal")?.value ?? ".";
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  const copy = async () => {
    await navigator.clipboard.writeText(address);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const share = () => {
    // Words a person can follow, with the whole account: the QR's own text means nothing in a chat.
    const units = toUsdcUnits(amount);
    const text = units > 0n
      ? t("receive.shareTextAmount", { amount: formatLinkAmount(units, language), address })
      : t("receive.shareText", { address });
    return navigator.share({ text }).catch(() => {});
  };

  return (
    <>
      <p style={typography.body3} className="text-center text-text-secondary">
        {t("receive.hint")}
      </p>

      <div className="mt-5 flex justify-center">
        <QrCode value={payload} size={200} label={t("receive.qrLabel")} />
      </div>
      <p style={typography.label3} className="mt-3 text-center">
        {t("receive.network")}
      </p>
      <p style={typography.body3} className="mt-1 text-center font-mono text-text-secondary">
        {truncateAddress(address)}
      </p>

      <Card className="mt-5 flex items-center justify-between gap-3 px-5 py-4">
        <button type="button" onClick={() => setEditing(true)} className="min-w-0 flex-1 text-left">
          <span style={typography.body4} className="block text-text-tertiary">
            {t("receive.amount")}
          </span>
          <span style={typography.heading3} className="mt-0.5 block break-all">
            {draft ? `$${formatDraft(draft, locale, "USD")}` : t("receive.addAmount")}
          </span>
        </button>
        {draft && (
          <button
            type="button"
            aria-label={t("receive.clearAmount")}
            onClick={() => {
              setDraft("");
              setEditing(false);
            }}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border-light bg-white text-text-secondary active:opacity-70"
          >
            <X size={14} />
          </button>
        )}
      </Card>

      {editing ? (
        <div className="mt-3">
          <Keypad
            decimalSeparator={separator}
            backspaceLabel={t("common.back")}
            onDigit={(digit) => setDraft(appendDigit(draft, digit))}
            onDecimal={() => setDraft(appendDecimal(draft))}
            onBackspace={() => setDraft(backspace(draft))}
          />
          <Button variant="secondary" className="mt-3" onClick={() => setEditing(false)}>
            {t("receive.done")}
          </Button>
        </div>
      ) : (
        <div className="mt-5 flex gap-3">
          <Button variant="secondary" onClick={copy}>
            <Copy size={18} />
            {copied ? t("receive.copied") : t("receive.copy")}
          </Button>
          {canShare && (
            <Button variant="black" onClick={share}>
              <Share2 size={18} />
              {t("receive.share")}
            </Button>
          )}
        </div>
      )}
    </>
  );
}
