"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { useI18n } from "@/lib/i18n/i18n-context";
import { Button } from "@/components/ui/button";
import { LanguagePicker } from "@/components/ui/language-picker";
import { RumaLogo } from "@/components/ui/ruma-logo";
import { OnboardingCarousel, type OnboardingSlide } from "@/components/onboarding/onboarding-carousel";
import {
  SendMoneyIllustration,
  ControlIllustration,
  WalletIllustration,
} from "@/components/onboarding/illustrations";
import { AcceptLegal } from "@/components/legal/accept-legal";
import { typography } from "@/constants/typography";
import { useLegalAcceptance } from "@/lib/legal/use-legal-acceptance";

export default function OnboardingWelcome() {
  const { t } = useI18n();
  const router = useRouter();

  const { accepted, accept } = useLegalAcceptance();
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect --
       The stored acceptance is read after mount. */
    if (accepted) setChecked(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [accepted]);

  const goToLogin = () => {
    if (!checked) return;
    accept();
    router.push("/onboarding/login");
  };

  const slides: OnboardingSlide[] = [
    {
      illustration: <SendMoneyIllustration className="h-full w-full" />,
      title: t("onboarding.welcome.slide1.title"),
      line: t("onboarding.welcome.slide1.line"),
    },
    {
      illustration: <ControlIllustration className="h-full w-full" />,
      title: t("onboarding.welcome.slide2.title"),
      line: t("onboarding.welcome.slide2.line"),
    },
    {
      illustration: <WalletIllustration className="h-full w-full" />,
      title: t("onboarding.welcome.slide3.title"),
      line: t("onboarding.welcome.slide3.line"),
    },
  ];

  return (
    <div
      className="flex min-h-dvh flex-col pb-8"
      style={{ background: "linear-gradient(180deg, #e8f0ff 0%, #f3f6ff 42%, #fafafa 100%)" }}
    >
      <div className="flex items-center justify-between pl-6 pr-18 pt-6">
        <RumaLogo />
        <LanguagePicker />
      </div>

      <OnboardingCarousel slides={slides} />

      <div className="mt-8 flex flex-col items-center gap-3 px-6">
        <div className="mb-1 w-full px-1">
          <AcceptLegal checked={checked} onChange={setChecked} />
        </div>
        <Button onClick={goToLogin} disabled={!checked}>
          {t("onboarding.welcome.startbutton")}
        </Button>
        <button
          onClick={goToLogin}
          disabled={!checked}
          style={typography.label1}
          className="py-2 text-text active:opacity-60 disabled:opacity-40"
        >
          {t("onboarding.welcome.login")}
        </button>
        <details className="group mt-1 px-2 text-center text-text-tertiary" style={typography.body7}>
          <summary className="inline-flex cursor-pointer list-none items-center gap-1 [&::-webkit-details-marker]:hidden">
            {t("legal.disclaimer.short")}
            <ChevronDown size={12} className="transition-transform group-open:rotate-180" />
          </summary>
          <p className="mt-1">{t("legal.disclaimer")}</p>
        </details>
      </div>
    </div>
  );
}
