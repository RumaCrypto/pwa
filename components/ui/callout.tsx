import type { ReactNode } from "react";
import clsx from "clsx";
import { typography } from "@/constants/typography";

interface CalloutProps {
  children: ReactNode;
  title?: ReactNode;
  className?: string;
  tone?: "info" | "warning" | "danger";
}

export function Callout({ children, title, className, tone = "info" }: CalloutProps) {
  return (
    <div
      className={clsx(
        "rounded-2xl px-4 py-4",
        tone === "info" && "bg-primary-light text-primary-dark",
        tone === "warning" && "border border-warning-border bg-warning-background text-text",
        tone === "danger" && "border border-danger-border bg-danger-background text-danger",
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
