"use client";

import { useRouter } from "next/navigation";

import { Screen } from "@/components/ui/screen";
import { Card } from "@/components/ui/card";
import { ListRow } from "@/components/ui/list-row";
import { RumiSticker } from "@/components/onboarding/stickers";
import { typography } from "@/constants/typography";

import { useI18n } from "@/lib/i18n/i18n-context";
import { COUNTRIES, countryFlag, countryName } from "@/lib/contacts/contacts";
import { afterSignIn } from "@/lib/links/pending-link";
import { useResidency } from "@/lib/settings/residency-context";

export default function OnboardingCountryStep() {
  const router = useRouter();
  const { t, language } = useI18n();
  const { setCountry } = useResidency();

  const choose = (country: string) => {
    setCountry(country);
    router.replace(afterSignIn());
  };

  return (
    <Screen title={t("onboarding.country.title")}>
      <div className="mb-6 flex items-center gap-4">
        <RumiSticker className="h-24 w-auto shrink-0" />
        <p style={typography.body2} className="text-text-tertiary">
          {t("onboarding.country.subtitle")}
        </p>
      </div>

      <Card divided>
        {COUNTRIES.map((code) => (
          <ListRow
            key={code}
            leading={
              <span aria-hidden className="text-2xl leading-none">
                {countryFlag(code)}
              </span>
            }
            title={countryName(code, language)}
            chevron
            onClick={() => choose(code)}
          />
        ))}
      </Card>
    </Screen>
  );
}
