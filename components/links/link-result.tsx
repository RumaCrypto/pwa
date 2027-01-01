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
        {/* Takes the space that is free, so on short screens nothing is left under the buttons. */}
        <div className="relative max-h-[min(27dvh,14rem)] min-h-20 flex-1 basis-20">
          {/* Absolute, or Safari doesn't know the sticker's height. */}
          <div className="absolute inset-0 flex justify-center">{sticker}</div>
        </div>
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
