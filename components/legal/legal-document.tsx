"use client";

import { Fragment, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Screen } from "@/components/ui/screen";
import { typography } from "@/constants/typography";
import { useI18n } from "@/lib/i18n/i18n-context";
import { LOCALES } from "@/lib/i18n/languages";
import { LEGAL_VERSION } from "@/lib/legal/acceptance";
import { parseInline, parseLegal } from "@/lib/legal/parse";

const CLAUSE = /^(\d+\.\d+\.)\s/;
const TERM = /^([^:]{1,48}):\s/;

export function LegalDocument({ title, source }: { title: string; source: string }) {
  const { t, language } = useI18n();
  const router = useRouter();
  const blocks = useMemo(() => parseLegal(source), [source]);

  // Opened from a link with no history (new tab, installed PWA): back goes to the app.
  const back = () => (window.history.length > 1 ? router.back() : router.replace("/"));

  return (
    <Screen title={title} backLabel={t("common.back")} onBack={back}>
      {language !== "es" && (
        <p style={typography.body3} className="mb-6 rounded-xl bg-primary-light px-4 py-3 text-primary-dark">
          {t("legal.translationNote")}
        </p>
      )}

      <p style={typography.body5} className="mb-2 text-text-tertiary">
        {t("legal.version", { version: versionDate(LOCALES[language]) })}
      </p>

      <article lang={language} className="text-text">
        {blocks.map((block, index) => {
          switch (block.kind) {
            case "h2":
              return (
                <h2 key={index} style={typography.heading3} className="mb-3 mt-8">
                  {block.text}
                </h2>
              );
            case "h3":
              return (
                <h3 key={index} style={typography.heading5} className="mb-2 mt-5">
                  {block.text}
                </h3>
              );
            case "p":
              return (
                <p key={index} style={typography.body3} className="mb-3">
                  <Clause text={block.text} />
                </p>
              );
            case "list":
              return (
                <ul key={index} style={typography.body3} className="mb-3 list-disc space-y-1.5 pl-5 marker:text-text-secondary">
                  {block.items.map((item) => (
                    <li key={item}>
                      <Term text={item} />
                    </li>
                  ))}
                </ul>
              );
            case "table":
              // Stacked cards: three columns don't fit a phone.
              return (
                <div key={index} className="mb-4 space-y-2">
                  {block.rows.map((row) => (
                    <div key={row[0]} className="rounded-xl border border-border-light bg-white px-4 py-3">
                      <p style={typography.label3}>{row[0]}</p>
                      {row.slice(1).map((cell, column) => (
                        <p key={column} style={typography.body4} className="mt-1.5">
                          <span className="text-text-tertiary">{block.head[column + 1]}: </span>
                          {cell}
                        </p>
                      ))}
                    </div>
                  ))}
                </div>
              );
          }
        })}
      </article>
    </Screen>
  );
}

function versionDate(locale: string) {
  return new Date(`${LEGAL_VERSION}T12:00:00`).toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" });
}

function Clause({ text }: { text: string }) {
  const match = text.match(CLAUSE);
  if (!match) return <Inline text={text} />;
  return (
    <>
      <span className="font-semibold">{match[1]}</span> <Inline text={text.slice(match[0].length)} />
    </>
  );
}

function Term({ text }: { text: string }) {
  const match = text.match(TERM);
  if (!match) return <Inline text={text} />;
  return (
    <>
      <span className="font-semibold">{match[1]}:</span> <Inline text={text.slice(match[0].length)} />
    </>
  );
}

function Inline({ text }: { text: string }) {
  return parseInline(text).map((part, index) =>
    part.href ? (
      <Link key={index} href={part.href} className="text-primary underline underline-offset-2">
        {part.text}
      </Link>
    ) : (
      <Fragment key={index}>{part.text}</Fragment>
    )
  );
}
