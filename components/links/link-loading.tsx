"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Screen } from "@/components/ui/screen";
import { typography } from "@/constants/typography";
import { useI18n } from "@/lib/i18n/i18n-context";

const SLOW_MS = 10_000;

/** The shape of an open link. After a while it offers a way out, without saying anything about money. */
export function LinkLoading({ slowMs = SLOW_MS }: { slowMs?: number }) {
  const { t } = useI18n();
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), slowMs);
    return () => clearTimeout(timer);
  }, [slowMs]);

  return (
    <Screen
      footer={
        <>
          {/* Here from the start, so screen readers hear its text arrive. */}
          <div role="status" style={typography.body3} className="text-center text-text-tertiary">
            {slow && <p className="mb-3">{t("links.slow")}</p>}
          </div>
          {slow && (
            <Button variant="secondary" onClick={() => window.location.reload()}>
              {t("links.own.retry")}
            </Button>
          )}
        </>
      }
    >
      <span className="sr-only">{t("common.loading")}</span>
      <div aria-hidden className="motion-safe:animate-pulse">
        <div className="-mx-6 -mt-6 rounded-b-3xl bg-primary-dark px-6 pb-8 pt-12">
          <div className="h-12 w-12 rounded-full bg-white/20" />
          <div className="mt-4 h-5 w-32 rounded-full bg-white/15" />
          <div className="mt-1 flex h-[54px] items-center">
            <div className="h-9 w-36 rounded-xl bg-white/20" />
          </div>
        </div>
        <div className="mt-6 h-5 rounded-full bg-card" />
        <div className="mt-6 h-5 rounded-full bg-card" />
        <div className="mt-7 h-24 rounded-2xl bg-card" />
      </div>
    </Screen>
  );
}
