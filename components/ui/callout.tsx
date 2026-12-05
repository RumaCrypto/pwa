import type { ReactNode } from "react";
import clsx from "clsx";
import { typography } from "@/constants/typography";

interface CalloutProps {
  children: ReactNode;
  title?: ReactNode;
  className?: string;
  tone?: "info" | "warning";
}

export function Callout({ children, title, className, tone = "info" }: CalloutProps) {
  return (
    <div
      className={clsx(
        "rounded-2xl px-4 py-4",
        tone === "warning" ? "border border-warning-border bg-warning-background text-text" : "bg-primary-light text-primary-dark",
        className
      )}
    >
      {title && (
        <p style={typography.heading4} className="mb-1">
          {title}
        </p>
      )}
      <div style={typography.body3}>{children}</div>
    </div>
  );
}
