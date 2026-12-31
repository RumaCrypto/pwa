"use client";

import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import clsx from "clsx";

import { Screen } from "@/components/ui/screen";
import { typography } from "@/constants/typography";

interface LinkMessageProps {
  icon: LucideIcon;
  tone?: "info" | "danger";
  title: ReactNode;
  hint?: ReactNode;
  /** Under the text, full width. */
  children?: ReactNode;
  footer: ReactNode;
}

/** A link with nothing to send: one icon, one sentence, one way out. */
export function LinkMessage({ icon: Icon, tone = "info", title, hint, children, footer }: LinkMessageProps) {
  return (
    <Screen footer={footer}>
      <div className="flex flex-1 flex-col items-center justify-center text-center">
        <span
          className={clsx(
            "flex h-20 w-20 items-center justify-center rounded-full",
            tone === "danger" ? "bg-danger-background text-danger" : "bg-primary-light text-primary",
          )}
        >
          <Icon size={34} aria-hidden />
        </span>
        <h1 style={typography.heading1} className="mt-6 max-w-80 text-balance wrap-anywhere">
          {title}
        </h1>
        {hint && (
          <p style={typography.body1} className="mt-2 max-w-80 text-balance text-text-tertiary wrap-anywhere">
            {hint}
          </p>
        )}
        {children && <div className="mt-8 w-full">{children}</div>}
      </div>
    </Screen>
  );
}
