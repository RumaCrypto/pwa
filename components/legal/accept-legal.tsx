"use client";

import { Fragment } from "react";
import Link from "next/link";
import { Check } from "lucide-react";
import clsx from "clsx";
import { typography } from "@/constants/typography";
import { useI18n } from "@/lib/i18n/i18n-context";

const LINKS = {
  "{terms}": { href: "/legal/terms", key: "legal.terms.title" },
  "{privacy}": { href: "/legal/privacy", key: "legal.privacy.title" },
} as const;

/** "I accept the Terms and the Privacy Policy" checkbox, with both documents linked. */
export function AcceptLegal({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  const { t } = useI18n();
  // Placeholders stay in the template when no value is passed; swap them for links.
  const parts = t("legal.accept.label").split(/(\{terms\}|\{privacy\})/);

  return (
    <label className="flex cursor-pointer items-start gap-3 text-left">
      <input
        type="checkbox"
        className="peer sr-only"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span
        aria-hidden
        className={clsx(
          "mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2 transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary",
          checked ? "border-primary bg-primary text-white" : "border-text-secondary bg-white"
        )}
      >
        {checked && <Check size={14} strokeWidth={3} />}
      </span>
      <span style={typography.body4} className="text-text-tertiary">
        {parts.map((part, index) => {
          const link = LINKS[part as keyof typeof LINKS];
          return link ? (
            <Link key={index} href={link.href} className="font-semibold text-primary underline underline-offset-2">
              {t(link.key)}
            </Link>
          ) : (
            <Fragment key={index}>{part}</Fragment>
          );
        })}
      </span>
    </label>
  );
}
