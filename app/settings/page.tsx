"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { usePrivy } from "@privy-io/react-auth";
import { useI18n } from "@/lib/i18n/i18n-context";
import { LANGUAGES, type Language } from "@/lib/i18n/languages";
import { useMoney } from "@/lib/money/money-context";
import { CURRENCIES, CURRENCY_CODES } from "@/lib/money/currencies";
import { fromNumber } from "@/lib/money/money";
import { COUNTRIES, countryName } from "@/lib/contacts/contacts";
import { useResidency } from "@/lib/settings/residency-context";
import { useUsername } from "@/lib/settings/use-username";
import { FLAGS } from "@/lib/flags";
import { forgetLink } from "@/lib/links/pending-link";
import { deviceStorage } from "@/lib/links/pending-send";
import { useConvertMode } from "@/lib/intents/own-wallet/convert-mode";
import { CARD_BACKGROUNDS, DEFAULT_CARD_BACKGROUND, type CardBackgroundId } from "@/lib/settings/card-backgrounds";
import { useCardBackground } from "@/lib/settings/home-card-settings";
import { USERNAME_MAX_LENGTH, emailName, normalizeUsername } from "@/lib/settings/username";
import { Screen } from "@/components/ui/screen";
import { Card } from "@/components/ui/card";
import { ListRow } from "@/components/ui/list-row";
import { Callout } from "@/components/ui/callout";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { typography } from "@/constants/typography";

export default function SettingsPage() {
  const { t, language, setLanguage } = useI18n();
  const { displayCurrency, setDisplayCurrency, format } = useMoney();
  const { country: residencyCountry, setCountry: setResidencyCountry } = useResidency();
  const { logout } = usePrivy();
  const router = useRouter();

  const handleSignOut = async () => {
    // The next person on this phone must not see it.
    if (FLAGS.requestLinks) forgetLink(deviceStorage());
    await logout();
    router.replace("/onboarding");
  };

  return (
    <Screen title={t("settings")} backLabel={t("common.back")}>
      <UsernameSection />

      <CardBackgroundSection />

      <Section title={t("settings.selectLanguage")}>
        <Card divided>
          {LANGUAGES.map((lang) => (
            <ListRow
              key={lang}
              title={t(`settings.language.${lang}` as `settings.language.${Language}`)}
              selected={lang === language}
              onClick={() => setLanguage(lang)}
            />
          ))}
        </Card>
      </Section>

      <Section title={t("settings.selectCountry")} hint={t("settings.countryHint")}>
        <Card divided>
          {COUNTRIES.map((code) => (
            <ListRow
              key={code}
              title={countryName(code, language)}
              selected={code === residencyCountry}
              onClick={() => setResidencyCountry(code)}
            />
          ))}
        </Card>
      </Section>

      <Section title={t("settings.selectCurrency")} hint={t("settings.currencyHint")}>
        <Card divided>
          {CURRENCY_CODES.map((code) => (
            <ListRow
              key={code}
              title={code}
              leading={
                <span style={typography.label1} className="w-7 text-text-secondary">
                  {CURRENCIES[code].symbol}
                </span>
              }
              selected={code === displayCurrency}
              onClick={() => setDisplayCurrency(code)}
            />
          ))}
        </Card>
      </Section>

      {FLAGS.ownWalletDeposits && <ConvertModeSection />}

      <Section title={t("settings.legal")}>
        <Card divided>
          <ListRow title={t("legal.terms.title")} chevron onClick={() => router.push("/legal/terms")} />
          <ListRow title={t("legal.privacy.title")} chevron onClick={() => router.push("/legal/privacy")} />
        </Card>
      </Section>

      <Section title={t("settings.security")}>
        <Card divided>
          <ListRow
            title={t("privateKey.title")}
            subtitle={t("privateKey.rowHint")}
            chevron
            onClick={() => router.push("/settings/private-key")}
          />
          <ListRow title={t("settings.signOut")} className="text-danger" onClick={handleSignOut} />
        </Card>
      </Section>
    </Screen>
  );
}

function CardBackgroundSection() {
  const { t } = useI18n();
  const { choice, setChoice } = useCardBackground();
  // Until they pick, the default reads as selected (a seasonal one may show on home meanwhile).
  const selected = choice ?? DEFAULT_CARD_BACKGROUND;

  return (
    <Section title={t("settings.cardBackground")}>
      <div role="radiogroup" aria-label={t("settings.cardBackground")} className="grid grid-cols-4 gap-3">
        {(Object.keys(CARD_BACKGROUNDS) as CardBackgroundId[]).map((id) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={id === selected}
            onClick={() => setChoice(id)}
            className="flex flex-col items-center gap-1.5 active:opacity-70"
          >
            <span
              className={clsx(
                "h-11 w-full rounded-xl",
                id === selected && "outline-2 outline-offset-2 outline-primary",
              )}
              style={{ background: `${CARD_BACKGROUNDS[id].css}, var(--color-primary-dark)` }}
            />
            <span style={typography.body5}>{t(`settings.cardBackground.${id}`)}</span>
          </button>
        ))}
      </div>
    </Section>
  );
}

function ConvertModeSection() {
  const { t } = useI18n();
  const [mode, setMode] = useConvertMode();
  const on = mode === "auto";

  return (
    <Section title={t("settings.ownWallet")}>
      <Card>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          onClick={() => setMode(on ? "manual" : "auto")}
          className="flex w-full items-center gap-3 px-4 py-3.5 text-left"
        >
          <span className="min-w-0 flex-1">
            <span style={typography.body1} className="block">
              {t("settings.ownWallet.autoConvert")}
            </span>
            <span style={typography.body4} className="mt-0.5 block text-text-secondary">
              {t("settings.ownWallet.autoConvertHint")}
            </span>
          </span>
          <span aria-hidden className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${on ? "bg-primary" : "bg-border-light"}`}>
            <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? "translate-x-[18px]" : "translate-x-0.5"}`} />
          </span>
        </button>
      </Card>
    </Section>
  );
}

function UsernameSection() {
  const { t } = useI18n();
  const { username, email, setUsername } = useUsername();
  const [draft, setDraft] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect --
       The stored name is read after mount; mirror it into the field once known. */
    setDraft(username ?? "");
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [username]);

  const unchanged = normalizeUsername(draft) === username;

  const save = () => {
    setUsername(draft);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  return (
    <Section title={t("settings.username")} hint={t("settings.usernameHint")}>
      <div className="flex gap-2">
        <Input
          className="min-w-0 flex-1"
          maxLength={USERNAME_MAX_LENGTH}
          placeholder={emailName(email) ?? t("settings.usernamePlaceholder")}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setSaved(false);
          }}
        />
        <div className="w-28 shrink-0">
          <Button variant="black" onClick={save} disabled={unchanged}>
            {saved ? t("settings.usernameSaved") : t("settings.usernameSave")}
          </Button>
        </div>
      </div>
    </Section>
  );
}

function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mb-8">
      <h2 style={typography.caption2} className="mb-3 uppercase text-text-secondary">
        {title}
      </h2>
      {hint && (
        <p style={typography.body4} className="mb-3 text-text-secondary">
          {hint}
        </p>
      )}
      {children}
    </section>
  );
}
