"use client";

import { useRouter } from "next/navigation";
import { usePrivy } from "@privy-io/react-auth";
import type { Address } from "viem";

import { Screen } from "@/components/ui/screen";
import { Card } from "@/components/ui/card";
import { ListRow } from "@/components/ui/list-row";
import { typography } from "@/constants/typography";

import { useI18n } from "@/lib/i18n/i18n-context";
import { COUNTRIES, countryName } from "@/lib/contacts/contacts";
import { useResidency } from "@/lib/settings/residency-context";
import { FLAGS } from "@/lib/flags";
import { requestGasTopUp } from "@/lib/gas/client";

export default function OnboardingCountryStep() {
  const router = useRouter();
  const { t, language } = useI18n();
  const { setCountry } = useResidency();
  const { user, getAccessToken } = usePrivy();

  const choose = (country: string) => {
    setCountry(country);
    // A new user's first step is usually a purchase with nothing in the wallet,
    // so give it gas now, in the background. If the wallet is not ready yet or
    // this fails, the top-up before their first transaction covers it.
    const address = user?.wallet?.address as Address | undefined;
    if (FLAGS.gasDrip && address) {
      void getAccessToken()
        .then((token) => requestGasTopUp(address, token))
        .catch((error) => console.warn("[gas-drip] onboarding top-up failed; the pre-send top-up will cover it", error));
    }
    router.replace("/home");
  };

  return (
    <Screen title={t("onboarding.country.title")}>
      <p style={typography.body1} className="mb-6 text-text-secondary">
        {t("onboarding.country.subtitle")}
      </p>

      <Card divided>
        {COUNTRIES.map((code) => (
          <ListRow key={code} title={countryName(code, language)} chevron onClick={() => choose(code)} />
        ))}
      </Card>
    </Screen>
  );
}
