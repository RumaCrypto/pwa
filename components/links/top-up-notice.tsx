"use client";

import { Callout } from "@/components/ui/callout";
import { FLAGS } from "@/lib/flags";
import { useI18n } from "@/lib/i18n/i18n-context";
import { formatLinkAmount } from "@/lib/links/rules";
import { displayCents } from "@/lib/links/screen-state";
import { usePendingTopUp } from "@/lib/links/use-reminder";

/** While adding money for a link: how much is missing, and for whom. */
export function TopUpNotice() {
  // FLAGS is fixed at build time, so this never changes the hook order.
  if (!FLAGS.requestLinks) return null;
  return <Notice />;
}

function Notice() {
  const { t, language } = useI18n();
  const topUp = usePendingTopUp();
  if (!topUp) return null;
  // The same two figures as on the link's page.
  const above = (units: bigint) => formatLinkAmount(displayCents(units, "up"), language);
  const title = topUp.missing > 0n ? t("links.topUp", { amount: above(topUp.missing), name: topUp.name }) : t("gas.insufficientFunds");
  return (
    <Callout title={title} className="mb-6 wrap-anywhere">
      {t("links.topUpHint", { amount: above(topUp.suggested) })}
    </Callout>
  );
}
