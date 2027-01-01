"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Address } from "viem";
import clsx from "clsx";

import { Button } from "@/components/ui/button";
import { Keypad } from "@/components/ui/keypad";
import { Screen } from "@/components/ui/screen";
import { NameSheet } from "@/components/settings/name-sheet";
import { LinkHero } from "@/components/links/link-hero";
import { LinkReady } from "@/components/links/link-ready";
import { typography } from "@/constants/typography";
import { useLocalAmount } from "@/hooks/use-local-amount";
import { useOwnLinks } from "@/hooks/use-own-links";
import { useI18n } from "@/lib/i18n/i18n-context";
import { LOCALES } from "@/lib/i18n/languages";
import type { TranslationKey } from "@/lib/i18n/translations";
import { askErrorKey, askUnits, keepDraft } from "@/lib/links/ask";
import { LinkApiError, linkUrl, type LinkApi, type LinkDraft } from "@/lib/links/client";
import { markOpenRequests } from "@/lib/links/open-requests";
import { deviceStorage } from "@/lib/links/pending-send";
import { LINK_NOTE_MAX_LENGTH, formatLinkAmount, linkName, linkNote } from "@/lib/links/rules";
import { appendDecimal, appendDigit, backspace, formatDraft } from "@/lib/money/amount-input";

interface AskFormProps {
  api: LinkApi;
  address: Address;
  /** The name they chose, never one taken from their email. */
  username: string | null;
  onSaveName: (name: string) => void;
}

interface MadeLink {
  id: string;
  url: string;
  amount: string;
  note?: string;
}

const CREATE_BUTTON = "ask-create";

export function AskForm({ api, address, username, onSaveName }: AskFormProps) {
  const { t, language } = useI18n();
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState<string | undefined>();
  const [editing, setEditing] = useState<"name" | "note" | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<TranslationKey | null>(null);
  const [ready, setReady] = useState<MadeLink | null>(null);
  const { links, reload } = useOwnLinks(api);

  // Refs, so a second tap in the same instant sees them.
  const busy = useRef(false);
  const draft = useRef<LinkDraft | null>(null);
  const created = useRef<string | null>(null);
  const mounted = useRef(true);
  /** Where the page was, to return to after the ready screen. */
  const leftAt = useRef<number | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useLayoutEffect(() => {
    if (ready || leftAt.current === null) return;
    window.scrollTo(0, leftAt.current);
    document.getElementById(CREATE_BUTTON)?.focus({ preventScroll: true });
    leftAt.current = null;
  }, [ready]);

  /** A used link is never offered again: the next tap makes another. */
  const dropDraft = useCallback((id: string) => {
    if (draft.current?.id === id) draft.current = null;
  }, []);

  const locale = LOCALES[language];
  const separator = new Intl.NumberFormat(locale).formatToParts(1.1).find((p) => p.type === "decimal")?.value ?? ".";
  const asked = askUnits(amount);
  const named = linkName(username ?? "");
  const local = useLocalAmount(asked.ok ? asked.units : 0n);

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

  const noteProblem = (text: string) => (linkNote(text).ok ? null : t("links.note.notAllowed"));
  const saveNote = (text: string) => {
    const noted = linkNote(text);
    if (noted.ok) setNote(noted.note);
    setError(null);
  };

  /** Shows the link, made first when needed. */
  const create = async () => {
    if (busy.current || !asked.ok) return;
    if (!named.ok) {
      setEditing("name");
      return;
    }
    busy.current = true;
    setError(null);
    try {
      const next = keepDraft(draft.current, { address, units: asked.units, name: named.name, note }, links ?? []);
      draft.current = next;
      if (created.current !== next.id) {
        setCreating(true);
        await api.create(next, language);
        created.current = next.id;
        markOpenRequests(deviceStorage(), address, Date.now());
        reload();
      }
      // They left, or it is another account now.
      if (!mounted.current) return;
      leftAt.current = window.scrollY;
      setReady({ id: next.id, url: linkUrl(window.location.origin, next.id), amount: formatLinkAmount(asked.units, language), note });
    } catch (failure) {
      const code = failure instanceof LinkApiError ? failure.code : "";
      setError(askErrorKey(code));
      if (code === "name-not-allowed") setEditing("name");
      if (code === "note-not-allowed") setEditing("note");
    } finally {
      busy.current = false;
      setCreating(false);
    }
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
  const message = !asked.ok ? t(`links.amount.${asked.reason}`) : firstLink ? t("links.publicAccount") : null;

  return (
    <Screen
      // Less room above, so the last row of keys fits on short phones.
      className="pt-5!"
      title={t("links.title")}
      backLabel={t("common.back")}
      action={
        <Link href="/receive/links" style={typography.label2} className="-my-2 shrink-0 py-3 text-primary active:opacity-70">
          {t("links.own.title")}
        </Link>
      }
      footer={
        <>
          {/* One container for both, so the button's description never disappears. */}
          <p
            id="ask-note"
            aria-live="polite"
            style={typography.body4}
            className={clsx("mb-3 flex min-h-5 items-center justify-center text-center", error ? "text-danger" : "text-text-tertiary")}
          >
            {error ? t(error) : message}
          </p>
          <Button id={CREATE_BUTTON} onClick={create} disabled={!asked.ok || creating} aria-describedby="ask-note">
            {t(creating ? "links.creating" : "links.create")}
          </Button>
        </>
      }
    >
      <LinkHero label={local ? `${t("links.youAsk")} · ${local}` : t("links.youAsk")} amount={`US$${formatDraft(amount, locale, "USD")}`}>
        <p style={typography.body3} className="wrap-anywhere">
          {named.ok && (
            <>
              {t("links.seenAs")} <strong>{named.name}</strong> ·{" "}
            </>
          )}
          <button type="button" disabled={creating} onClick={() => setEditing("name")} className="-mx-2 -my-3 px-2 py-3 underline underline-offset-2 active:opacity-70">
            {t(named.ok ? "links.change" : "links.chooseName")}
          </button>
        </p>
        <p style={typography.body3} className="mt-2 wrap-anywhere">
          {note && <>“{note}” · </>}
          <button type="button" disabled={creating} onClick={() => setEditing("note")} className="-mx-2 -my-3 px-2 py-3 underline underline-offset-2 active:opacity-70">
            {t(note ? "links.change" : "links.note.add")}
          </button>
        </p>
      </LinkHero>

      <div className="mt-4">
        <Keypad
          decimalSeparator={separator}
          backspaceLabel={t("common.back")}
          onDigit={(digit) => edit(appendDigit(amount, digit))}
          onDecimal={() => edit(appendDecimal(amount))}
          onBackspace={() => edit(backspace(amount))}
        />
      </div>

      <NameSheet
        open={editing === "name"}
        onClose={() => setEditing(null)}
        current={username}
        placeholder={t("settings.usernamePlaceholder")}
        hint={t("links.name.hint")}
        validate={nameProblem}
        onSave={(name) => {
          onSaveName(name);
          setError(null);
        }}
      />
      <NameSheet
        open={editing === "note"}
        onClose={() => setEditing(null)}
        current={note ?? null}
        title={t("links.note")}
        placeholder={t("links.note.placeholder")}
        maxLength={LINK_NOTE_MAX_LENGTH}
        hint={t("links.note.hint")}
        validate={noteProblem}
        onSave={saveNote}
      />
    </Screen>
  );
}
