"use client";

import type { ReactNode } from "react";

import { Screen } from "@/components/ui/screen";
import { typography } from "@/constants/typography";

interface LinkResultProps {
  sticker: ReactNode;
  title: string;
  /** Already formatted, "$" included. */
  amount: string;
  /** The details, as `DetailRow`s. */
  rows: ReactNode;
  children?: ReactNode;
  footer: ReactNode;
}

/** The money arrived: the same good news for who sent it and who asked for it. */
export function LinkResult({ sticker, title, amount, rows, children, footer }: LinkResultProps) {
  return (
    <Screen footer={footer}>
      <div className="flex flex-1 flex-col justify-center">
        <div className="flex h-[27dvh] max-h-56 justify-center">{sticker}</div>
        <h1 style={typography.heading1} className="mt-6 text-center text-balance wrap-anywhere">
          {title}
        </h1>
        <p style={typography.display2} className="mt-1 whitespace-nowrap text-center text-primary">
          {amount}
        </p>
        <div className="mt-6 divide-y divide-border-light">{rows}</div>
        {children}
      </div>
    </Screen>
  );
}
