import { describe, expect, it } from "vitest";
import { LEGAL_VERSION, acceptanceRecord, acceptedCurrent, readAcceptance } from "./acceptance";
import { parseInline, parseLegal } from "./parse";
import { LEGAL_DOCUMENTS } from "./documents";
import { LANGUAGES } from "@/lib/i18n/languages";

describe("parseLegal", () => {
  it("reads headings, paragraphs, lists and tables", () => {
    const blocks = parseLegal("## 1. Uno\n\n### Sub\n\nTexto\nseguido\n\n- a\n- b\n\n| A | B |\n| 1 | 2 |");
    expect(blocks).toEqual([
      { kind: "h2", text: "1. Uno" },
      { kind: "h3", text: "Sub" },
      { kind: "p", text: "Texto seguido" },
      { kind: "list", items: ["a", "b"] },
      { kind: "table", head: ["A", "B"], rows: [["1", "2"]] },
    ]);
  });

  // Translations must mirror the Spanish original block for block.
  const shape = (source: string) =>
    parseLegal(source).map((b) => {
      if (b.kind === "p") return `p ${b.text.match(/^\d+\.\d+\./)?.[0] ?? ""}`;
      if (b.kind === "list") return `list ${b.items.length}`;
      if (b.kind === "table") return `table ${b.head.length}x${b.rows.length}`;
      return b.kind;
    });

  it("keeps every numbered section of both documents", () => {
    const sections = (source: string) => parseLegal(source).filter((b) => b.kind === "h2").length;
    expect(sections(LEGAL_DOCUMENTS.terms.es)).toBe(12);
    expect(sections(LEGAL_DOCUMENTS.privacy.es)).toBe(7);
  });

  for (const doc of ["terms", "privacy"] as const) {
    for (const lang of LANGUAGES) {
      it(`${doc} in ${lang} matches the Spanish structure`, () => {
        expect(shape(LEGAL_DOCUMENTS[doc][lang])).toEqual(shape(LEGAL_DOCUMENTS[doc].es));
      });

      it(`${doc} in ${lang} has full table rows and no [placeholders]`, () => {
        const source = LEGAL_DOCUMENTS[doc][lang];
        for (const block of parseLegal(source)) {
          if (block.kind !== "table") continue;
          for (const row of block.rows) expect(row).toHaveLength(block.head.length);
        }
        expect(source.replace(/\[[^\]]+\]\([^)]+\)/g, "")).not.toMatch(/\[[^\]]*\]/);
      });
    }
  }
});

describe("parseInline", () => {
  it("splits links out of text", () => {
    expect(parseInline("la [Política](/legal/privacy), que")).toEqual([
      { text: "la " },
      { text: "Política", href: "/legal/privacy" },
      { text: ", que" },
    ]);
  });
});

describe("acceptance", () => {
  it("round-trips a record of the current version", () => {
    const record = acceptanceRecord(new Date("2026-12-10T12:00:00Z"));
    expect(record).toEqual({ version: LEGAL_VERSION, acceptedAt: "2026-12-10T12:00:00.000Z" });
    expect(acceptedCurrent(readAcceptance(JSON.stringify(record)))).toBe(true);
  });

  it("asks again after a version bump", () => {
    expect(acceptedCurrent({ version: "2020-01-01", acceptedAt: "2020-01-01T00:00:00Z" })).toBe(false);
  });

  it("treats missing or malformed storage as not accepted", () => {
    expect(readAcceptance(null)).toBeNull();
    expect(readAcceptance("nope")).toBeNull();
    expect(readAcceptance('{"version":1}')).toBeNull();
    expect(acceptedCurrent(null)).toBe(false);
  });
});
