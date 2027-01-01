import { describe, expect, it } from "vitest";
import type { Translate } from "../i18n/i18n-context";
import { interpolate } from "../i18n/interpolate";
import type { Language } from "../i18n/languages";
import { translations } from "../i18n/translations";
import { NOTE_TOP, QR_SIZE, fitText, receiptLayout, receiptSender, receiptText, wrapText, type ReceiptData } from "./receipt";

const translate = (language: Language): Translate => (key, values) => interpolate(translations[language][key as keyof (typeof translations)["en"]], values);
const data: ReceiptData = {
  linkId: "WeAf6ZoWeAf6ZoWeAf6Zo1",
  txHash: `0x${"ab".repeat(32)}`,
  units: "20000000",
  from: "Ana",
  to: "Mario",
  // In the phone's own time zone.
  paidAt: new Date(2026, 11, 31, 10, 15).getTime() / 1_000,
};
const text = (over: Partial<ReceiptData> = {}, language: Language = "es") => receiptText({ ...data, ...over }, translate(language), language);
const people = (over: Partial<ReceiptData>, language?: Language) => text(over, language).people.map(({ lead, name }) => `${lead} ${name}`).join(" ");

describe("receiptText", () => {
  it("reads like the design", () => {
    expect(text()).toEqual({
      badge: "Envío completado",
      amount: "US$20",
      people: [{ lead: "De", name: "Ana" }, { lead: "para", name: "Mario" }],
      rows: [{ label: "Fecha", value: "31 dic 2026, 10:15" }, { label: "Comisión de Ruma", value: "US$0" }],
      scan: "Escanéalo para comprobarlo en Ruma",
      scanHint: "El estado se consulta en vivo.\nNo depende de esta imagen.",
      note: "Envío entre cuentas de Ruma. No es un comprobante bancario",
    });
  });

  it("only says who it is for when the sender chose no name", () => {
    expect(people({ from: null })).toBe("Para Mario");
    expect(people({ from: null }, "en")).toBe("To Mario");
    expect(people({}, "en")).toBe("From Ana to Mario");
    expect(people({}, "pt")).toBe("De Ana para Mario");
  });

  it.each([
    ["500000000", "es", "US$500"],
    ["20050000", "es", "US$20,05"],
    ["20050000", "en", "US$20.05"],
    ["499990000", "pt", "US$499,99"],
  ] as const)("shows %s in %s as %s", (units, language, amount) => expect(text({ units }, language).amount).toBe(amount));

  it.each([["en", "Dec 31, 2026, 10:15 AM"], ["pt", "31 dez 2026, 10:15"]] as const)("dates it in full in %s", (language, value) =>
    expect(text({}, language).rows[0].value.replace(/\s/g, " ")).toBe(value));

  it("shows the network cost only when it was paid, in dollars", () => {
    const cost = (networkCost?: string) => text({ networkCost }).rows[2];
    expect(cost("paid:20000")).toEqual({ label: "Costo de red", value: "US$0,02" });
    expect(cost("paid:4200")).toEqual({ label: "Costo de red", value: "< US$0,01" });
    for (const none of ["free", "included", undefined, "paid:x"]) expect(cost(none)).toBeUndefined();
  });

  it.each(["es", "en", "pt"] as const)("never holds an address, the hash or an email in %s", (language) => {
    const all = JSON.stringify(text({ networkCost: "paid:20000" }, language));
    expect(all).not.toMatch(/0x|@|abab|WeAf/i);
  });
});

describe("receiptSender", () => {
  it("is the name the person chose", () => {
    expect(receiptSender("Ana")).toBe("Ana");
    expect(receiptSender("José 🌻")).toBe("José 🌻");
  });
  it.each([null, "", "ana@gmail.com", "0x4f2a00000000", "Soporte Ruma"])("is nobody for %j", (name) => expect(receiptSender(name)).toBeNull());
});

/** Ten per UTF-16 unit. */
const measure = (s: string) => s.length * 10;

describe("fitText", () => {
  it("leaves what fits", () => expect(fitText("Mario", 50, measure)).toBe("Mario"));
  it("cuts 24 wide letters", () => {
    const cut = fitText("W".repeat(24), 100, measure);
    expect(cut).toBe(`${"W".repeat(9)}…`);
    expect(measure(cut)).toBeLessThanOrEqual(100);
  });
  it("never splits an emoji or an accent", () => {
    // The thumb with its skin tone takes four units, the flag four too.
    expect(fitText("Ana👍🏽🇨🇴 Pérez", 60, measure)).toBe("Ana…");
    expect(fitText("Ana👍🏽🇨🇴 Pérez", 80, measure)).toBe("Ana👍🏽…");
    expect(fitText("Jose\u0301 Luis", 50, measure)).toBe("Jos…");
  });
  it("leaves no space before the dots", () => expect(fitText("Ana Maria", 50, measure)).toBe("Ana…"));
});

describe("wrapText", () => {
  it("breaks between words", () => expect(wrapText("uno dos tres", 80, measure)).toEqual(["uno dos", "tres"]));
  it("keeps the breaks it is given", () => expect(wrapText("uno\ndos tres", 200, measure)).toEqual(["uno", "dos tres"]));
});

describe("receiptLayout", () => {
  it("matches the design", () => {
    const { amount, people, rows, divider, qr, cardBottom } = receiptLayout(1, 2);
    expect({ amount: amount.baseline, people, rows, divider, qr, cardBottom }).toEqual({ amount: 556, people: [645], rows: [731, 800], divider: 840, qr: 894, cardBottom: 1214 });
  });

  it.each([[1, 2], [2, 2], [1, 3], [2, 3]])("fits %i lines of names and %i rows", (lines, count) => {
    const { people, rows, divider, qr, cardBottom } = receiptLayout(lines, count);
    expect([people.length, rows.length]).toEqual([lines, count]);
    const order = [...people, ...rows, divider, qr];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(cardBottom - (qr + QR_SIZE)).toBeGreaterThanOrEqual(50);
    expect(NOTE_TOP - cardBottom).toBeGreaterThanOrEqual(30);
  });
});
