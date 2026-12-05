import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { typography } from "@/constants/typography";

interface OptionCardProps {
  title: ReactNode;
  description?: ReactNode;
  /** Small tag above the title, such as "Advanced". */
  tag?: ReactNode;
  /** Shown under the description, e.g. the logos of the networks an option covers. */
  leading?: ReactNode;
  href: string;
}

/** A RadioCard look that goes straight to `href` on tap: for pickers with no Continue step. */
export function OptionCard({ title, description, tag, leading, href }: OptionCardProps) {
  return (
    <Link
      href={href}
      className="flex w-full items-center gap-3 rounded-2xl border border-border-light bg-white px-4 py-4 text-left transition-colors active:bg-primary-light"
    >
      <span className="min-w-0 flex-1">
        {tag && (
          <span
            style={typography.label5}
            className="mb-1.5 inline-block rounded-full border border-border-light bg-white px-2 py-0.5 text-text-secondary"
          >
            {tag}
          </span>
        )}
        <span style={typography.heading4} className="block">
          {title}
        </span>
        {description && (
          <span style={typography.body4} className="mt-1 block text-text-secondary">
            {description}
          </span>
        )}
        {leading && <span className="mt-3 block">{leading}</span>}
      </span>
      <ChevronRight size={18} aria-hidden className="shrink-0 text-text-secondary" />
    </Link>
  );
}
