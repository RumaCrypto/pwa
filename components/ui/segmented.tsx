"use client";

import { forwardRef } from "react";
import clsx from "clsx";
import { typography } from "@/constants/typography";

interface SegmentedProps<T extends string> {
  options: readonly { value: T; label: string }[];
  value: T | null;
  onChange: (value: T) => void;
  ariaLabel: string;
  invalid?: boolean;
}

/** A row of mutually exclusive choices, for two or three short options. */
function SegmentedInner<T extends string>(
  { options, value, onChange, ariaLabel, invalid }: SegmentedProps<T>,
  ref: React.ForwardedRef<HTMLDivElement>,
) {
  return (
    <div
      ref={ref}
      role="radiogroup"
      aria-label={ariaLabel}
      tabIndex={-1}
      className={clsx("flex gap-1 rounded-xl border bg-card p-1 outline-none", invalid ? "border-danger" : "border-transparent")}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(option.value)}
            style={typography.label4}
            className={clsx(
              "h-10 flex-1 rounded-lg px-2 transition-colors",
              selected ? "bg-white text-primary" : "text-text-tertiary",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export const Segmented = forwardRef(SegmentedInner) as <T extends string>(
  props: SegmentedProps<T> & { ref?: React.Ref<HTMLDivElement> },
) => React.ReactElement;
