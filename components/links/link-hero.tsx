import type { ReactNode } from "react";
import clsx from "clsx";
import { Avatar } from "@/components/ui/avatar";
import { typography } from "@/constants/typography";
import { CARD_BACKGROUNDS } from "@/lib/settings/card-backgrounds";

/** Long amounts shrink instead of wrapping. */
function amountStyle(amount: string) {
  if (amount.length > 14) return typography.heading1;
  return amount.length > 10 ? typography.display3 : typography.display2;
}

interface LinkHeroProps {
  /** Above the amount, such as "Mario te pide". */
  label: ReactNode;
  /** Already formatted, "US$" included. */
  amount: string;
  /** Shows this name's initials above the label. */
  avatarName?: string;
  /** "top" fills the head of a `Screen` without a title, edge to edge. */
  shape?: "card" | "top";
  /** A line under the amount. */
  children?: ReactNode;
}

/** Who asks and how much, over the default balance card background. */
export function LinkHero({ label, amount, avatarName, shape = "card", children }: LinkHeroProps) {
  // At the top of a screen without a title, this is the title.
  const Heading = shape === "top" ? "h1" : "div";
  return (
    <section
      className={clsx("text-white", shape === "card" ? "rounded-3xl px-5 py-5" : "-mx-6 -mt-6 rounded-b-3xl px-6 pb-8 pt-12")}
      style={{ background: `${CARD_BACKGROUNDS.bills.css}, var(--color-primary-dark)` }}
    >
      {avatarName && <Avatar name={avatarName} className="mb-4 bg-white! text-primary!" />}
      <Heading>
        <span style={typography.body3} className="block wrap-anywhere text-white/80">
          {label}
        </span>{" "}
        {/* One line height, so nothing moves while typing. */}
        <span style={{ ...amountStyle(amount), lineHeight: "54px" }} className="mt-1 block whitespace-nowrap">
          {amount}
        </span>
      </Heading>
      {children && <div className="mt-2">{children}</div>}
    </section>
  );
}

/** What the money is for, quoted: they are the words of whoever asks. */
export function LinkNote({ note }: { note: string }) {
  return (
    <p style={typography.body2} className="wrap-anywhere">
      “{note}”
    </p>
  );
}
