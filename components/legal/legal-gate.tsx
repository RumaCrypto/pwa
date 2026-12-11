"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import { usePrivy } from "@privy-io/react-auth";
import { Button } from "@/components/ui/button";
import { typography } from "@/constants/typography";
import { useI18n } from "@/lib/i18n/i18n-context";
import { useLegalAcceptance } from "@/lib/legal/use-legal-acceptance";
import { AcceptLegal } from "./accept-legal";

/** Blocks a signed-in user who hasn't accepted the current version (older accounts, version bumps). */
export function LegalGate() {
  const { t } = useI18n();
  const pathname = usePathname();
  const { ready, authenticated } = usePrivy();
  const { accepted, loaded, accept } = useLegalAcceptance();
  const [checked, setChecked] = useState(false);

  const exempt = pathname.startsWith("/onboarding") || pathname.startsWith("/legal");
  if (!ready || !authenticated || !loaded || accepted || exempt) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="legal-gate-title"
        className="w-full max-w-md rounded-t-3xl bg-background px-6 pb-8 pt-6"
      >
        <h2 id="legal-gate-title" style={typography.heading2}>
          {t("legal.accept.title")}
        </h2>
        <p style={typography.body3} className="mt-2 text-text-secondary">
          {t("legal.accept.body")}
        </p>
        <div className="mt-5">
          <AcceptLegal checked={checked} onChange={setChecked} />
        </div>
        <Button className="mt-6" disabled={!checked} onClick={accept}>
          {t("legal.accept.button")}
        </Button>
      </div>
    </div>
  );
}
