"use client";

import { forwardRef, useState } from "react";
import clsx from "clsx";
import { Check, ChevronDown, Search } from "lucide-react";
import { Sheet } from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";
import { typography } from "@/constants/typography";

interface SelectFieldProps {
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  allowOther: boolean;
  otherLabel: string;
  otherPlaceholder: string;
  searchPlaceholder: string;
  placeholder?: string;
  onChange: (value: string) => void;
  /** Gets the value just set: the prop has not caught up yet when a pick calls it. */
  onBlur?: (value: string) => void;
  invalid?: boolean;
  valid?: boolean;
}

const OTHER = Symbol("other");

/** A field that opens a searchable list; "Other" (or a value not in the list) is typed by hand. */
export const SelectField = forwardRef<HTMLButtonElement, SelectFieldProps>(function SelectField(
  { label, value, options, allowOther, otherLabel, otherPlaceholder, searchPlaceholder, placeholder, onChange, onBlur, invalid, valid },
  ref,
) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const listed = options.find((option) => option.value === value);
  const [other, setOther] = useState(value !== "" && !listed);
  const typing = other || (value !== "" && !listed);

  const shown = options.filter((option) => option.label.toLowerCase().includes(query.trim().toLowerCase()));

  const pick = (choice: string | typeof OTHER) => {
    setOpen(false);
    setQuery("");
    if (choice === OTHER) {
      setOther(true);
      onChange("");
    } else {
      setOther(false);
      onChange(choice);
      onBlur?.(choice);
    }
  };

  return (
    <>
      <button
        ref={ref}
        type="button"
        onClick={() => setOpen(true)}
        className={clsx(
          "flex h-14 w-full items-center justify-between gap-2.5 rounded-xl border bg-white px-4 text-left",
          invalid ? "border-danger" : "border-border-light",
        )}
      >
        <span style={typography.body1} className={clsx("truncate", !listed && !typing && "text-text-secondary")}>
          {typing ? otherLabel : (listed?.label ?? placeholder ?? "")}
        </span>
        {valid && !typing ? <Check size={18} className="text-success" /> : <ChevronDown size={18} className="text-text-secondary" />}
      </button>

      {typing && (
        <Input
          className="mt-2"
          invalid={invalid}
          value={value}
          autoFocus={other && value === ""}
          onChange={(event) => onChange(event.target.value)}
          onBlur={(event) => onBlur?.(event.target.value)}
          placeholder={otherPlaceholder}
        />
      )}

      <Sheet open={open} onClose={() => setOpen(false)} title={label}>
        <Input
          leading={<Search size={18} className="text-text-secondary" />}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={searchPlaceholder}
          // Takes focus from the field behind, which would otherwise keep the typing.
          autoFocus
          className="mb-3"
        />
        <ul>
          {shown.map((option) => (
            <li key={option.value}>
              <SheetRow selected={!typing && option.value === value} onClick={() => pick(option.value)}>
                {option.label}
              </SheetRow>
            </li>
          ))}
          {allowOther && (
            <li>
              <SheetRow selected={typing} onClick={() => pick(OTHER)}>
                {otherLabel}
              </SheetRow>
            </li>
          )}
        </ul>
      </Sheet>
    </>
  );
});

function SheetRow({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={typography.body1}
      className="flex w-full items-center justify-between border-b border-border-light py-3.5 text-left"
    >
      {children}
      {selected && <Check size={18} className="text-primary" />}
    </button>
  );
}
