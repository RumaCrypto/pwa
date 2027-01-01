import { describe, expect, it } from "vitest";
import { LANGUAGES } from "../i18n/languages";
import { linkPreview } from "./preview";
import type { PublicLink } from "./rules";

const basics = { name: "Mario", units: "20000000", serverNow: 1 };
const open = {
  ...basics, status: "open", address: `0x${"c3".repeat(20)}`, salt: `0x${"ab".repeat(32)}`, expiresAt: 2, pending: false,
} satisfies PublicLink;

describe("linkPreview", () => {
  it.each([
    ["es", "Mario te pide US$20", "Ábrelo para ver los detalles"],
    ["en", "Mario is asking you for US$20", "Open it to see the details"],
    ["pt", "Mario te pede US$20", "Abra para ver os detalhes"],
  ] as const)("says who asks and how much in %s", (language, title, description) => {
    expect(linkPreview(open, language)).toEqual({ title, description });
  });

  it("writes cents as the language does", () => {
    expect(linkPreview({ ...open, units: "20050000" }, "es").title).toBe("Mario te pide US$20,05");
    expect(linkPreview({ ...open, units: "20050000" }, "en").title).toBe("Mario is asking you for US$20.05");
  });

  it("still says it while a transfer is on its way", () => {
    expect(linkPreview({ ...open, pending: true }, "es").title).toBe("Mario te pide US$20");
  });

  it.each<[string, PublicLink | null]>([
    ["no link", null],
    ["blocked", { status: "blocked", serverNow: 1 }],
    ["cancelled", { ...basics, status: "cancelled", pending: false }],
    ["expired", { ...basics, status: "expired", pending: false }],
    ["completed", { ...basics, status: "completed", completedAt: 1 }],
  ])("says nothing about anyone when %s", (_, link) => {
    for (const language of LANGUAGES) expect(linkPreview(link, language)).toEqual({ title: "Enlace de Ruma" });
  });
});
