"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Address } from "viem";
import clsx from "clsx";

import { Button } from "@/components/ui/button";
import { Keypad } from "@/components/ui/keypad";
import { Screen } from "@/components/ui/screen";
import { NameSheet } from "@/components/settings/name-sheet";
import { LinkHero } from "@/components/links/link-hero";
import { LinkReady } from "@/components/links/link-ready";
import { OwnLinks } from "@/components/links/own-links";
import { typography } from "@/constants/typography";
import { useOwnLinks } from "@/hooks/use-own-links";
import { useI18n } from "@/lib/i18n/i18n-context";
import { LOCALES } from "@/lib/i18n/languages";
import type { TranslationKey } from "@/lib/i18n/translations";
import { askErrorKey, askUnits, keepDraft } from "@/lib/links/ask";
import { LinkApiError, linkUrl, type LinkApi, type LinkDraft } from "@/lib/links/client";
import { formatLinkAmount, linkName } from "@/lib/links/rules";
import { shareUrl } from "@/lib/links/share";
import { appendDecimal, appendDigit, backspace, formatDraft } from "@/lib/money/amount-input";

interface AskFormProps {
  api: LinkApi;
  address: Address;
  /** The name they chose, never one taken from their email. */
  username: string | null;
  onSaveName: (name: string) => void;
  initialAmount: string;
}

interface MadeLink {
  id: string;
  url: string;
  amount: string;
}

const SHARE_BUTTON = "ask-share";
const QR_BUTTON = "ask-qr";

export function AskForm({ api, address, username, onSaveName, initialAmount }: AskFormProps) {
  const { t, language } = useI18n();
  const [amount, setAmount] = useState(initialAmount);
  const [editingName, setEditingName] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<TranslationKey | null>(null);
  const [ready, setReady] = useState<(MadeLink & { showQr: boolean }) | null>(null);
  const { links, failed, reload } = useOwnLinks(api);

  // Refs, so a second tap in the same instant sees them.
  const busy = useRef(false);
  const draft = useRef<LinkDraft | null>(null);
  const created = useRef<string | null>(null);
  const mounted = useRef(true);
  /** Where to return to after the ready screen. */
  const leftAt = useRef<{ button: string; scroll: number } | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useLayoutEffect(() => {
    if (ready || !leftAt.current) return;
    window.scrollTo(0, leftAt.current.scroll);
    document.getElementById(leftAt.current.button)?.focus({ preventScroll: true });
    leftAt.current = null;
  }, [ready]);

  const openReady = (link: MadeLink, showQr: boolean) => {
    leftAt.current = { button: showQr ? QR_BUTTON : SHARE_BUTTON, scroll: window.scrollY };
    setReady({ ...link, showQr });
  };

  /** A used link is never offered again: the next tap makes another. */
  const dropDraft = useCallback((id: string) => {
    if (draft.current?.id === id) draft.current = null;
  }, []);

  const locale = LOCALES[language];
  const separator = new Intl.NumberFormat(locale).formatToParts(1.1).find((p) => p.type === "decimal")?.value ?? ".";
  const asked = askUnits(amount);
  const named = linkName(username ?? "");

  const edit = (next: string) => {
    // The link being made has the amount on screen.
    if (busy.current) return;
    setAmount(next);
    setError(null);
  };

  const nameProblem = (text: string) => {
    const result = linkName(text);
    if (result.ok) return null;
    return t(result.reason === "empty" ? "links.name.empty" : "links.name.notAllowed");
  };

  /** The link to show, made first when needed. Null when there is none. */
  const makeLink = async (): Promise<MadeLink | null> => {
    if (busy.current || !asked.ok) return null;
    if (!named.ok) {
      setEditingName(true);
      return null;
    }
    busy.current = true;
    setError(null);
    try {
      const next = keepDraft(draft.current, { address, units: asked.units, name: named.name }, links ?? []);
      draft.current = next;
      // Already made: no waiting, so iOS still counts the tap.
      if (created.current !== next.id) {
        setCreating(true);
        await api.create(next, language);
        created.current = next.id;
        reload();
      }
      // They left, or it is another account now.
      if (!mounted.current) return null;
      return { id: next.id, url: linkUrl(window.location.origin, next.id), amount: formatLinkAmount(asked.units, language) };
    } catch (failure) {
      const code = failure instanceof LinkApiError ? failure.code : "";
      setError(askErrorKey(code));
      if (code === "name-not-allowed") setEditingName(true);
      return null;
    } finally {
      busy.current = false;
      setCreating(false);
    }
  };

  const share = async () => {
    const link = await makeLink();
    if (link && (await shareUrl(link.url)) === "blocked") openReady(link, false);
  };

  const showQr = async () => {
    const link = await makeLink();
    if (link) openReady(link, true);
  };

  if (ready) {
    return (
      <LinkReady
        {...ready}
        api={api}
        onClosed={dropDraft}
        onBack={() => {
          setReady(null);
          reload();
        }}
      />
    );
  }

  // Until we know they made one before, say what a link reveals.
  const firstLink = !links?.length;
  const note = !asked.ok ? t(`links.amount.${asked.reason}`) : firstLink ? t("links.publicAccount") : null;

  return (
    <Screen
      title={t("links.title")}
      backLabel={t("common.back")}
      footer={
        <>
          {/* One container for both, so the buttons' description never disappears. */}
          <p
            id="ask-note"
            aria-live="polite"
            style={typography.body4}
            className={clsx("mb-3 flex min-h-5 items-center justify-center text-center", error ? "text-danger" : "text-text-tertiary")}
          >
            {error ? t(error) : note}
          </p>
          {/* Side by side: stacked, they would cover the keypad on short phones. */}
          <div className="flex gap-3">
            <Button id={QR_BUTTON} variant="secondary" className="flex-2" onClick={showQr} disabled={!asked.ok || creating} aria-describedby="ask-note">
              {t("links.showQr")}
            </Button>
            <Button id={SHARE_BUTTON} className="flex-3" onClick={share} disabled={!asked.ok || creating} aria-describedby="ask-note">
              {t(creating ? "links.creating" : "links.share")}
            </Button>
          </div>
        </>
      }
    >
      <LinkHero label={t("links.youAsk")} amount={`$${formatDraft(amount, locale, "USD")}`}>
        <p style={typography.body3} className="wrap-anywhere">
          {named.ok && (
            <>
              {t("links.seenAs")} <strong>{named.name}</strong> ·{" "}
            </>
          )}
          <button type="button" disabled={creating} onClick={() => setEditingName(true)} className="-mx-2 -my-3 px-2 py-3 underline underline-offset-2 active:opacity-70">
            {t(named.ok ? "links.change" : "links.chooseName")}
          </button>
        </p>
      </LinkHero>

      <div className="mt-5">
        <Keypad
          decimalSeparator={separator}
          backspaceLabel={t("common.back")}
          onDigit={(digit) => edit(appendDigit(amount, digit))}
          onDecimal={() => edit(appendDecimal(amount))}
          onBackspace={() => edit(backspace(amount))}
        />
      </div>

      <OwnLinks links={links} failed={failed} onRetry={reload} />

      <NameSheet
        open={editingName}
        onClose={() => setEditingName(false)}
        current={username}
        placeholder={t("settings.usernamePlaceholder")}
        hint={t("links.name.hint")}
        validate={nameProblem}
        onSave={(name) => {
          onSaveName(name);
          setError(null);
        }}
      />
    </Screen>
  );
}
