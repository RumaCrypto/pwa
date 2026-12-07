"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/hooks/use-auth";
import { useI18n } from "@/lib/i18n/i18n-context";
import { useResidency } from "@/lib/settings/residency-context";
import { useParaAuthFlow } from "@/providers/para-auth-flow";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { typography } from "@/constants/typography";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Sign-in and sign-up are one step: Para tells a new email from a returning
 * one after the code. The code is entered on Para's page, in a popup, and
 * Para creates the wallet for a new account before the flow resolves.
 */
export default function LoginStep() {
  const { t } = useI18n();
  const router = useRouter();
  const { authenticated } = useAuth();
  const { startEmail, cancel, pending, blockedUrl, reopen } = useParaAuthFlow();
  const { country, loaded: residencyLoaded } = useResidency();

  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Wait on `residencyLoaded` so a returning user with a country already
    // saved isn't bounced through the country step on every login.
    if (!authenticated || !residencyLoaded) return;
    router.replace(country ? "/home" : "/onboarding/country");
  }, [authenticated, residencyLoaded, country, router]);

  const handleContinue = async () => {
    setError(null);
    try {
      await startEmail(email.trim());
    } catch (err) {
      // Cancelling is the user's choice, not a failure to report.
      if (err instanceof Error && /cancel/i.test(err.message)) return;
      setError(t("onboarding.liveness.error"));
    }
  };

  const validEmail = EMAIL_PATTERN.test(email.trim());

  return (
    <div className="flex flex-1 flex-col justify-between px-6 pb-8 pt-16">
      <div className="flex flex-1 flex-col justify-center gap-6">
        {pending ? (
          <div>
            <h1 style={typography.display3} className="mb-2">
              {t("onboarding.verify.title")}
            </h1>
            <p style={typography.body1} className="text-text-secondary">
              {t("onboarding.verify.popupDescription", { email: email.trim() })}
            </p>
          </div>
        ) : (
          <>
            <div>
              <h1 style={typography.display3} className="mb-2">
                {t("onboarding.email.title")}
              </h1>
              <p style={typography.body1} className="text-text-secondary">
                {t("onboarding.email.description")}
              </p>
            </div>
            <Input
              type="email"
              inputMode="email"
              autoComplete="email"
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && validEmail) void handleContinue();
              }}
              placeholder={t("onboarding.email.placeholder")}
            />
          </>
        )}

        {error && (
          <p style={typography.body3} className="text-danger">
            {error}
          </p>
        )}
      </div>

      <div className="flex flex-col gap-3">
        {pending ? (
          <>
            {/* Shown when the browser blocked the window; a tap is allowed to open it. */}
            {blockedUrl && <Button onClick={reopen}>{t("onboarding.verify.openWindow")}</Button>}
            <Button variant="secondary" onClick={() => void cancel()}>
              {t("common.cancel")}
            </Button>
          </>
        ) : (
          <Button onClick={handleContinue} disabled={!validEmail}>
            {t("onboarding.email.login")}
          </Button>
        )}
      </div>
    </div>
  );
}
