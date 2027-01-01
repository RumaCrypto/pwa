"use client";

import { Loader2 } from "lucide-react";

import { LinkHero } from "@/components/links/link-hero";
import { ReportLink } from "@/components/links/report-link";
import { Button } from "@/components/ui/button";
import { Screen } from "@/components/ui/screen";
import { typography } from "@/constants/typography";
import { useI18n } from "@/lib/i18n/i18n-context";
import { formatLinkAmount } from "@/lib/links/rules";

interface LinkConfirmingProps {
  id: string;
  /** Null when this device doesn't have the transfer's details. */
  transfer: { name: string; units: bigint } | null;
  /** What we can say so far. */
  message: string;
  onHome: () => void;
}

/** We don't know yet, so there is no send button and no claim about the money. */
export function LinkConfirming({ id, transfer, message, onHome }: LinkConfirmingProps) {
  const { t, language } = useI18n();
  // The hero, when there is one, is already the heading.
  const Message = transfer ? "p" : "h1";
  return (
    <Screen
      className="pb-4!"
      footer={
        <>
          <Button variant="secondary" onClick={onHome}>
            {t("links.goHome")}
          </Button>
          <ReportLink id={id} className="-mb-4 mt-2" />
        </>
      }
    >
      {transfer && (
        <LinkHero shape="top" avatarName={transfer.name} label={t("links.sendingTo", { name: transfer.name })} amount={formatLinkAmount(transfer.units, language)} />
      )}
      <div className="flex flex-1 flex-col items-center justify-center py-8 text-center">
        <span className="flex h-20 w-20 items-center justify-center rounded-full bg-primary-light text-primary">
          <Loader2 size={34} className="motion-safe:animate-spin" aria-hidden />
        </span>
        <Message style={typography.heading3} className="mt-6 max-w-72 text-balance">
          {message}
        </Message>
      </div>
    </Screen>
  );
}
