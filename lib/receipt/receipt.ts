import type { Hex } from "viem";
import { operatingCostsSummary, parseNetworkCost } from "../gas/operating-costs";
import type { Translate } from "../i18n/i18n-context";
import { LOCALES, type Language } from "../i18n/languages";
import { formatTime } from "../datetime";
import type { DoneSend } from "../links/link-session";
import { formatLinkAmount, linkName } from "../links/rules";
import { formatMoney } from "../money/format";

export interface ReceiptData {
  linkId: string;
  txHash: Hex;
  units: string;
  /** The name the sender chose, never their email. */
  from: string | null;
  /** The name on the link: the page the QR opens shows the same one. */
  to: string;
  /** In seconds, from the block. */
  paidAt: number;
  networkCost?: string;
}

/** The person's own name, under the same rules as a link's: no emails, addresses or posing as Ruma. */
export function receiptSender(username: string | null): string | null {
  const checked = linkName(username ?? "");
  return checked.ok ? checked.name : null;
}

/** `username`: the sender's, as they chose it. */
export function receiptFor(linkId: string, { txHash, units, name, paidAt, networkCost }: DoneSend, username: string | null): ReceiptData {
  return { linkId, txHash, units: units.toString(), from: receiptSender(username), to: name, paidAt, networkCost };
}

/** In full, since the image is read any day: "31 dic 2026, 10:15". */
function receiptDate(date: Date, language: Language): string {
  const format = new Intl.DateTimeFormat(LOCALES[language], { day: "numeric", month: "short", year: "numeric" });
  const parts = format.formatToParts(date);
  const part = (type: string) => parts.find((each) => each.type === type)?.value.replace(".", "");
  const day = language === "en" ? format.format(date) : `${part("day")} ${part("month")} ${part("year")}`;
  return `${day}, ${formatTime(date, language)}`;
}

export function receiptText(data: ReceiptData, t: Translate, language: Language) {
  const people = data.from
    ? [{ lead: t("receipt.from"), name: data.from }, { lead: t("receipt.to"), name: data.to }]
    : [{ lead: t("receipt.onlyTo"), name: data.to }];
  const rows = [
    { label: t("activity.detail.date"), value: receiptDate(new Date(data.paidAt * 1_000), language) },
    { label: t("home.activity.service.rumaFee.out"), value: "US$0" },
  ];
  // As on the done screen: only when the person paid it, in dollars.
  const { network, networkBelowMinimum } = operatingCostsSummary(null, parseNetworkCost(data.networkCost), { kind: "usdc" });
  if (network) rows.push({ label: t("operatingCosts.network"), value: `${networkBelowMinimum ? "< " : ""}US${formatMoney(network, language)}` });

  return {
    badge: t("receipt.badge"),
    amount: formatLinkAmount(BigInt(data.units), language),
    people,
    rows,
    scan: t("receipt.scan"),
    scanHint: t("receipt.scanHint"),
    note: t("receipt.note"),
  };
}

type Measure = (text: string) => number;

/** What the eye reads as one letter: an emoji or an accented letter can take several characters. */
const letters = (text: string): string[] =>
  typeof Intl.Segmenter === "function" ? [...new Intl.Segmenter().segment(text)].map(({ segment }) => segment) : Array.from(text);

/** Cuts with "…" what doesn't fit. */
export function fitText(text: string, maxWidth: number, measure: Measure): string {
  if (measure(text) <= maxWidth) return text;
  const kept = letters(text);
  const cut = () => `${kept.join("").trimEnd()}…`;
  while (kept.length > 0 && measure(cut()) > maxWidth) kept.pop();
  return cut();
}

/** Lines that fit, broken between words and at "\n". */
export function wrapText(text: string, maxWidth: number, measure: Measure): string[] {
  return text.split("\n").flatMap((paragraph) => {
    const lines: string[] = [];
    for (const word of paragraph.split(" ")) {
      const longer = lines.length > 0 ? `${lines.at(-1)} ${word}` : word;
      if (lines.length > 0 && measure(longer) <= maxWidth) lines[lines.length - 1] = longer;
      else lines.push(word);
    }
    return lines;
  });
}

/** The space the QR takes. */
export const QR_SIZE = 232;
export const NOTE_TOP = 1258;

const NAME_LINE = 56;
const ROW = 69;

/** Heights in the 1080 × 1350 image; text ones are baselines. More lines tighten the rest, so the card always fits. */
export function receiptLayout(nameLines: number, rowCount: number) {
  const extra = NAME_LINE * (nameLines - 1) + ROW * (rowCount - 2);
  /** 0 as designed, 1 with both extra lines. */
  const tight = extra / (NAME_LINE + ROW);
  const lines = (count: number, first: number, step: number) => Array.from({ length: count }, (_, i) => Math.round(first + i * step));

  const people = lines(nameLines, 645 - 46 * tight, NAME_LINE);
  const rows = lines(rowCount, people.at(-1)! + 86 - 8 * tight, ROW - 8 * tight);
  const divider = rows.at(-1)! + 40;
  return {
    amount: { size: 190 - 30 * tight, baseline: Math.round(556 - 35 * tight) },
    people,
    rows,
    divider,
    qr: Math.round(divider + 54 - 8 * tight),
    cardBottom: Math.round(1214 + 12 * tight),
  };
}
