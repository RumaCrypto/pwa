"use client";

import type { ReactNode } from "react";
import { ArrowDownToLine, ArrowUpFromLine, Eye, EyeOff, Link2, ScanLine } from "lucide-react";
import clsx from "clsx";
import { typography } from "@/constants/typography";
import type { CardBackground } from "@/lib/settings/card-backgrounds";

export interface BalanceAction {
  label: string;
  onClick: () => void;
  /** Filled white, for the one step a new user should take first. */
  highlighted?: boolean;
}

interface BalanceCardProps {
  label: string;
  amount: { symbol: string; integer: string; decimal: string; fraction: string };
  pending?: boolean;
  hidden: boolean;
  onToggleHidden: () => void;
  hideLabel: string;
  showLabel: string;
  background: CardBackground;
  actions: { add: BalanceAction; withdraw: BalanceAction; ask?: BalanceAction; pay?: BalanceAction };
}

/** Darkens the picture behind the actions, so their labels stay readable over any background. */
const ACTIONS_FADE = "linear-gradient(to top, rgba(10,31,92,.9), rgba(10,31,92,.8) 100px, rgba(10,31,92,0) 160px)";

/** The home balance with the money actions inside it, over a user-chosen background. */
export function BalanceCard({
  label,
  amount,
  pending,
  hidden,
  onToggleHidden,
  hideLabel,
  showLabel,
  background,
  actions,
}: BalanceCardProps) {
  return (
    <section
      aria-label={label}
      data-background={background.id}
      className="rounded-3xl bg-primary-dark px-5 pb-5 pt-5 text-white"
      style={{ background: `${ACTIONS_FADE}, ${background.css}, var(--color-primary-dark)` }}
    >
      <p style={typography.body3} className="flex items-center gap-1 text-white/80">
        {label}
        <button
          type="button"
          onClick={onToggleHidden}
          aria-label={hidden ? showLabel : hideLabel}
          aria-pressed={hidden}
          className="-my-2 flex h-9 w-9 items-center justify-center rounded-full active:opacity-70"
        >
          {hidden ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
        </button>
      </p>

      <p style={typography.display2} className={clsx("mt-1", pending && "opacity-60")}>
        {hidden ? (
          "••••"
        ) : (
          <>
            <small className="text-2xl opacity-70">{amount.symbol}</small>
            {amount.integer}
            <small className="text-2xl opacity-70">
              {amount.decimal}
              {amount.fraction}
            </small>
          </>
        )}
      </p>

      {/* As wide as its longest label at least, so four still fit on small phones. */}
      <nav className="-mx-2 mt-6 grid auto-cols-[minmax(max-content,1fr)] grid-flow-col gap-1">
        <Action {...actions.add} icon={<ArrowDownToLine size={22} aria-hidden />} />
        <Action {...actions.withdraw} icon={<ArrowUpFromLine size={22} aria-hidden />} />
        {actions.ask && <Action {...actions.ask} icon={<Link2 size={22} aria-hidden />} />}
        {actions.pay && <Action {...actions.pay} icon={<ScanLine size={22} aria-hidden />} />}
      </nav>
    </section>
  );
}

function Action({ label, onClick, highlighted, icon }: BalanceAction & { icon: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="flex flex-col items-center gap-1.5 active:opacity-70">
      <span
        className={clsx(
          "flex h-12 w-12 items-center justify-center rounded-full backdrop-blur-sm",
          highlighted ? "bg-white text-primary" : "bg-white/15 text-white",
        )}
      >
        {icon}
      </span>
      <span style={typography.label3}>{label}</span>
    </button>
  );
}
