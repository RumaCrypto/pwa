import { typography } from "@/constants/typography";

interface SwitchRowProps {
  label: string;
  hint: string;
  on: boolean;
  onChange: (on: boolean) => void;
}

/** An option that is on or off, the whole row being the switch. Goes inside a Card. */
export function SwitchRow({ label, hint, on, onChange }: SwitchRowProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className="flex w-full items-center gap-3 px-4 py-3.5 text-left"
    >
      <span className="min-w-0 flex-1">
        <span style={typography.body1} className="block">
          {label}
        </span>
        <span style={typography.body4} className="mt-0.5 block text-text-secondary">
          {hint}
        </span>
      </span>
      <span aria-hidden className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${on ? "bg-primary" : "bg-border-light"}`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? "translate-x-[18px]" : "translate-x-0.5"}`} />
      </span>
    </button>
  );
}
