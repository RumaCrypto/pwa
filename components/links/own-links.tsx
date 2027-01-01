"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { Card } from "@/components/ui/card";
import { ListRow } from "@/components/ui/list-row";
import { typography } from "@/constants/typography";
import { formatDayAndTime } from "@/lib/datetime";
import { useI18n } from "@/lib/i18n/i18n-context";
import type { OwnLink } from "@/lib/links/handler";
import { formatLinkAmount, type PublicLink } from "@/lib/links/rules";

/** Every open link fits: there can be 10 at most. */
const FIRST = 10;

interface OwnLinksProps {
  links: OwnLink[] | null;
  failed: boolean;
  onRetry: () => void;
}

export function OwnLinks({ links, failed, onRetry }: OwnLinksProps) {
  const { t } = useI18n();
  const [all, setAll] = useState(false);
  // An old list is better than an error.
  const showError = failed && !links;
  if (!showError && !links) {
    return (
      <p style={typography.body3} className="text-text-secondary">
        {t("common.loading")}
      </p>
    );
  }
  if (links?.length === 0) {
    return (
      <div className="py-12 text-center">
        <p style={typography.heading4}>{t("links.own.empty")}</p>
        <p style={typography.body3} className="mt-1 text-balance text-text-tertiary">
          {t("links.own.emptyHint")}
        </p>
      </div>
    );
  }

  return (
    <section>
      {showError ? (
        <Card padded className="flex items-center justify-between gap-3">
          <p style={typography.body3} className="text-text-tertiary">
            {t("links.own.failed")}
          </p>
          <button type="button" onClick={onRetry} style={typography.label3} className="-my-2 min-h-11 shrink-0 text-primary active:opacity-70">
            {t("links.own.retry")}
          </button>
        </Card>
      ) : (
        <Card divided>
          {links!.slice(0, all ? undefined : FIRST).map((link) => (
            <OwnLinkRow key={link.id} link={link} />
          ))}
        </Card>
      )}
      {!all && links && links.length > FIRST && (
        <button
          type="button"
          onClick={() => setAll(true)}
          style={typography.label3}
          className="mx-auto mt-2 block min-h-11 px-4 text-primary active:opacity-70"
        >
          {t("links.own.more")}
        </button>
      )}
    </section>
  );
}

/** A link's status in words, with its date when it has one. */
export function useLinkStatus(): (link: PublicLink) => string {
  const { t, language } = useI18n();
  const when = (ms: number) => formatDayAndTime(new Date(ms), language);
  return (link) => {
    if ("pending" in link && link.pending) return t("links.own.confirming");
    if (link.status === "open") return t("links.own.open", { when: when(link.expiresAt) });
    if (link.status === "completed") return t("links.own.completed", { when: when(link.completedAt) });
    return t(`links.own.${link.status}`);
  };
}

function OwnLinkRow({ link }: { link: OwnLink }) {
  const router = useRouter();
  const { t, language } = useI18n();
  const status = useLinkStatus();
  const noted = link.note ? ` · ${link.note}` : "";

  return (
    <ListRow
      chevron
      onClick={() => router.push(`/p/${link.id}`)}
      title={link.status === "blocked" ? t("links.own.blocked") : <span className="wrap-anywhere">{formatLinkAmount(BigInt(link.units), language)}{noted}</span>}
      subtitle={link.status === "blocked" ? undefined : status(link)}
    />
  );
}
