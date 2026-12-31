"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Mail, Fingerprint } from "lucide-react";
import { OTPInput, SlotProps } from "input-otp";
import clsx from "clsx";
import { usePrivy, useLoginWithEmail, useLoginWithPasskey, useSignupWithPasskey } from "@privy-io/react-auth";
import { useI18n } from "@/lib/i18n/i18n-context";
import { useResidency } from "@/lib/settings/residency-context";
import { FLAGS } from "@/lib/flags";
import { afterSignIn, forgetUnlessResuming } from "@/lib/links/pending-link";
import { deviceStorage } from "@/lib/links/pending-send";
import { Button } from "@/components/ui/button";
import { RumiSticker } from "@/components/onboarding/stickers";
import { Input } from "@/components/ui/input";
import { typography } from "@/constants/typography";

type Step = "method" | "email" | "code";

const RESEND_SECONDS = 30;

export default function LoginMethodStep() {
  const { t } = useI18n();
  const router = useRouter();
  const { ready, authenticated } = usePrivy();
  const { sendCode, loginWithCode, state: emailState } = useLoginWithEmail();
  const { loginWithPasskey, state: passkeyState } = useLoginWithPasskey();
  const { signupWithPasskey, state: signupPasskeyState } = useSignupWithPasskey();
  const { country, loaded: residencyLoaded } = useResidency();

  const [step, setStep] = useState<Step>("method");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);

  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = window.setTimeout(() => setResendIn(resendIn - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [resendIn]);

  useEffect(() => {
    // Whoever signs in next may not be who left a link halfway on this phone.
    if (FLAGS.requestLinks && ready && !authenticated) forgetUnlessResuming(deviceStorage());
  }, [ready, authenticated]);

  useEffect(() => {
    // Wait on `residencyLoaded` so a returning user with a country already
    // saved isn't bounced through the country step on every login.
    if (!authenticated || !residencyLoaded) return;
    router.replace(country ? afterSignIn() : "/onboarding/country");
  }, [authenticated, residencyLoaded, country, router]);

  // Sign-in and sign-up are separate actions: a local flag can't tell whether
  // the user already has a passkey (new device, installed PWA, cleared data).
  // These headless hooks skip Privy's `createOnLogin`; the embedded wallet is
  // created by <EnsureEmbeddedWallet /> in the Privy provider.
  const handlePasskeyLogin = async () => {
    setError(null);
    try {
      await loginWithPasskey();
    } catch {
      setError(t("onboarding.loginMethod.passkeyLoginError"));
    }
  };

  const handlePasskeySignup = async () => {
    setError(null);
    try {
      await signupWithPasskey();
    } catch {
      setError(t("onboarding.loginMethod.passkeySignupError"));
    }
  };

  const handleSendCode = async () => {
    setError(null);
    try {
      await sendCode({ email });
      setCode("");
      setResendIn(RESEND_SECONDS);
      setStep("code");
    } catch {
      setError(t("onboarding.liveness.error"));
    }
  };

  const handleVerifyCode = async () => {
    setError(null);
    try {
      await loginWithCode({ code });
    } catch {
      setError(t("onboarding.liveness.error"));
    }
  };

  const goBack = () => {
    setError(null);
    setCode("");
    if (step === "method") router.push("/onboarding");
    else setStep(step === "code" ? "email" : "method");
  };

  const emailBusy = emailState.status === "sending-code" || emailState.status === "submitting-code";
  const passkeyBusy =
    passkeyState.status === "generating-challenge" ||
    passkeyState.status === "awaiting-passkey" ||
    passkeyState.status === "submitting-response";

  const signupPasskeyBusy =
    signupPasskeyState.status === "generating-challenge" ||
    signupPasskeyState.status === "awaiting-passkey" ||
    signupPasskeyState.status === "submitting-response";

  return (
    <div className="flex flex-1 flex-col justify-between px-6 pb-8 pt-6">
      <button
        type="button"
        onClick={goBack}
        aria-label={t("common.back")}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-border-light bg-white active:opacity-70"
      >
        <ArrowLeft size={18} />
      </button>
      <div className="flex flex-1 flex-col justify-center gap-6">
        {step === "method" && (
          <>
            <RumiSticker className="h-44 w-auto self-center" />
            <div className="text-balance text-center">
              <h1 style={typography.display3} className="mb-2">
                {t("onboarding.loginMethod.title")}
              </h1>
              <p style={typography.body1} className="text-text-tertiary">
                {t("onboarding.loginMethod.subtitle")}
              </p>
            </div>
          </>
        )}

        {step === "email" && (
          <>
            <div>
              <h1 style={typography.display3} className="mb-2">
                {t("onboarding.email.title")}
              </h1>
              <p style={typography.body1} className="text-text-tertiary">
                {t("onboarding.email.description")}
              </p>
            </div>
            <Input
              type="email"
              inputMode="email"
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t("onboarding.email.placeholder")}
            />
          </>
        )}

        {step === "code" && (
          <>
            <div>
              <h1 style={typography.display3} className="mb-2">
                {t("onboarding.verify.title")}
              </h1>
              <p style={typography.body1} className="text-text-tertiary">
                {t("onboarding.verify.description")}
              </p>
              <p style={typography.label1} className="mt-1 break-all">
                {email}
              </p>
            </div>
            <OTPInput
              maxLength={6}
              value={code}
              onChange={setCode}
              autoFocus
              containerClassName="flex justify-between gap-2"
              render={({ slots }) => (
                <>
                  {slots.map((slot, idx) => (
                    <OtpSlot key={idx} {...slot} />
                  ))}
                </>
              )}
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
        {step === "method" && (
          <>
            <Button onClick={() => setStep("email")}>
              <Mail size={20} />
              {t("onboarding.loginMethod.emailButton")}
            </Button>
            <Button
              variant="secondary"
              onClick={handlePasskeyLogin}
              disabled={passkeyBusy || signupPasskeyBusy}
            >
              <Fingerprint size={20} />
              {t("onboarding.loginMethod.passkeyButton")}
            </Button>
            <button
              type="button"
              onClick={handlePasskeySignup}
              disabled={passkeyBusy || signupPasskeyBusy}
              style={typography.body2}
              className="py-2 text-primary disabled:opacity-50"
            >
              {t("onboarding.loginMethod.passkeySignupButton")}
            </button>
          </>
        )}
        {step === "email" && (
          <Button onClick={handleSendCode} disabled={!email || emailBusy}>
            {t("onboarding.email.login")}
          </Button>
        )}
        {step === "code" && (
          <>
            <Button onClick={handleVerifyCode} disabled={code.length < 6 || emailBusy}>
              {t("onboarding.verify.button")}
            </Button>
            <button
              type="button"
              onClick={handleSendCode}
              disabled={resendIn > 0 || emailBusy}
              style={typography.body2}
              className="py-2 text-primary disabled:opacity-50"
            >
              {t("onboarding.verify.resend")}
              {resendIn > 0 && ` (${resendIn})`}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function OtpSlot({ char, isActive }: SlotProps) {
  return (
    <div
      style={typography.heading2}
      className={clsx(
        "flex h-14 flex-1 items-center justify-center rounded-xl border bg-white",
        isActive ? "border-primary" : "border-border-light"
      )}
    >
      {char}
    </div>
  );
}
