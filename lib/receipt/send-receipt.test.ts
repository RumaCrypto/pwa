import { describe, expect, it } from "vitest";
import { contactFromScanId, type Contact } from "../contacts/contacts";
import type { Translate } from "../i18n/i18n-context";
import { interpolate } from "../i18n/interpolate";
import { LANGUAGES, type Language } from "../i18n/languages";
import { translations } from "../i18n/translations";
import { fromNumber } from "../money/money";
import type { Order } from "../send/orders";
import { buildQuote } from "../send/quote";
import { NOTE_TOP, receiptLayout, receiptQrUrl, receiptText } from "./receipt";
import { sendReceipt } from "./send-receipt";

const HASH = `0x${"ab".repeat(32)}` as const;
const WALLET = "0x4f2a000000000000000000000000000000000001";
const ORIGIN = "https://ruma.example";
const translate = (language: Language): Translate => (key, values) => interpolate(translations[language][key as keyof (typeof translations)["en"]], values);

const common = {
  contactId: "c1", placeTxHash: HASH, phase: "completed", networkCost: "paid:20000",
  createdAt: new Date(2026, 11, 31, 10, 0), completedAt: new Date(2026, 11, 31, 10, 15),
} as const;
const bank: Order = { ...common, kind: "p2p", id: "71234", p2pOrderId: 71234n, quote: buildQuote(fromNumber(20, "USD"), 5.4, "BRL"), actualFiatAmount: 108_500_000n };
const ruma: Order = { ...common, kind: "ruma", id: HASH, quote: buildQuote(fromNumber(20, "USD"), 1, "USD", { fee: "none" }) };
const maria = { id: "c1", name: "María López", country: "BR", payout: { kind: "local", reference: "maria@pix.com" } } as Contact;

const read = (order: Order, { contact = maria as Contact | undefined, showTx = false, language = "es" as Language } = {}) =>
  receiptText({ ...sendReceipt(order, contact?.name, "Ana"), showTx }, translate(language), language);

describe("a send to a bank", () => {
  it("shows what arrived, in the local currency, and the order", () => {
    expect(read(bank)).toEqual({
      badge: "Envío completado",
      amount: "108,50 BRL",
      people: [{ lead: "De", name: "Ana" }, { lead: "para", name: "María López" }],
      rows: [{ label: "Fecha", value: "31 dic 2026, 10:15" }, { label: "Número de orden", value: "71234" }, { label: "Enviado", value: "US$20" }],
      scan: null,
      scanHint: null,
      note: "Envío hecho con Ruma. No es un comprobante bancario",
    });
  });

  it("says the transaction proves the order, not the deposit", () => {
    expect(read(bank, { showTx: true }).scanHint).toContain("no el depósito en el banco");
  });
});

it("a transfer to a Ruma account reads like a paid link's", () => {
  expect(read(ruma)).toMatchObject({
    amount: "US$20",
    rows: [{ label: "Fecha" }, { label: "Comisión de Ruma", value: "US$0" }, { label: "Costo de red", value: "US$0,02" }],
    note: "Envío entre cuentas de Ruma. No es un comprobante bancario",
  });
});

describe("what gives the wallet away", () => {
  it("has no QR unless the person asks for it", () => {
    const data = sendReceipt(ruma, maria.name, "Ana");
    expect(receiptQrUrl(data, ORIGIN)).toBeNull();
    expect(receiptQrUrl({ ...data, showTx: true }, ORIGIN)).toBe(`https://basescan.org/tx/${HASH}`);
  });

  it.each(LANGUAGES.flatMap((language) => [bank, ruma].map((order) => [language, order.kind, order] as const)))(
    "never writes an address, the hash or the payout details, in %s (%s)",
    (language, _kind, order) => {
      expect(JSON.stringify(read(order, { language, showTx: true }))).not.toMatch(/0x|@|abab|pix/i);
    },
  );

  it.each([
    ["an unsaved wallet", contactFromScanId(`scan:${WALLET}`)],
    ["a deleted contact", undefined],
    ["a contact named with an email", { ...maria, name: "maria@gmail.com" }],
  ])("doesn't name %s", (_, contact) => {
    const { people } = receiptText(sendReceipt(ruma, contact?.name, "Ana"), translate("es"), "es");
    expect(people[1]).toEqual({ lead: "para", name: "otra persona" });
  });
});

it.each([[1, 2], [2, 2], [1, 3], [2, 3]])("without a QR the image ends under the card, with %i lines of names and %i rows", (lines, count) => {
  const bare = receiptLayout(lines, count, false);
  const full = receiptLayout(lines, count);
  expect(bare.cardBottom).toBeGreaterThan(bare.rows.at(-1)! + 40);
  expect(bare.height).toBeLessThan(full.height);
  expect(bare.note).toBeGreaterThan(bare.cardBottom + 30);
  expect(bare.height).toBeGreaterThan(bare.note + 40);
  expect([full.height, full.note]).toEqual([1350, NOTE_TOP + 20]);
});
