"use client";

import { useEffect, useState } from "react";

import { OptionCard } from "@/components/ui/option-card";
import { useAutoRefresh } from "@/hooks/use-auto-refresh";
import { useI18n } from "@/lib/i18n/i18n-context";
import { mustVerifyToBuy } from "@/lib/limits/limits";
import { useLimits } from "@/lib/limits/limits-context";

const CHECK_MS = 30_000;

/** Adding from the bank. With a limit of $0 it says to verify first, and goes there instead of to a dead end. */
export function BankOption() {
  const { t } = useI18n();
  const { limits, refetch } = useLimits();
  const mustVerify = mustVerifyToBuy(limits);

  // Already known on arrival, so it may be from before verifying.
  const [knownBefore] = useState(mustVerify);
  useEffect(() => {
    if (knownBefore) void refetch();
  }, [knownBefore, refetch]);
  const check = async () => {
    if (mustVerify) await refetch();
  };
  useAutoRefresh(check, check, CHECK_MS);

  const hint = t("cashflow.add.bankHint");
  return (
    <OptionCard
      title={t("cashflow.add.bank")}
      description={
        mustVerify ? (
          // The usual text keeps its room, so the options below don't move.
          <span className="grid *:[grid-area:1/1]">
            <span aria-hidden className="invisible">
              {hint}
            </span>
            <span className="text-text">
              {t("cashflow.add.verifyFirst")} <span className="font-semibold text-primary">{t("limits.method.verify")}</span>
            </span>
          </span>
        ) : (
          hint
        )
      }
      href={mustVerify ? "/limits" : "/add-money/bank"}
    />
  );
}
