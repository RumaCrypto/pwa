"use client";

import type { ReactNode } from "react";
import { typography } from "@/constants/typography";
import { useI18n } from "@/lib/i18n/i18n-context";

/** An amount that depends on the price, highlighted once it has moved against the user. */
export function PriceValue({ moved, children }: { moved: boolean; children: ReactNode }) {
  return <span className={moved ? "text-primary-dark transition-colors" : "transition-colors"}>{children}</span>;
}

/** Under that amount, when a tap found a worse price and placed nothing. */
export function PriceUpdated({ show }: { show: boolean }) {
  const { t } = useI18n();
  return (
    <p role="status" style={typography.body4} className={show ? "pb-2.5 text-right text-primary-dark" : undefined}>
      {show && t("price.updated")}
    </p>
  );
}
