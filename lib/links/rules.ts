import type { Address, Hex } from "viem";
import { LOCALES, type Language } from "../i18n/languages";
import { normalizeUsername } from "../settings/username";
import type { LinkFields } from "./fingerprint";

export type LinkStatus = "open" | "completed" | "cancelled";

/** Times are in ms. */
export interface LinkRecord extends LinkFields {
  id: string;
  userId: string;
  language: Language;
  createdAt: number;
  expiresAt: number;
  status: LinkStatus;
  txHash?: Hex;
  completedAt?: number;
  blocked: boolean;
}

export type PublicLink =
  | { status: "open"; name: string; note?: string; units: string; address: Address; salt: Hex; expiresAt: number; pending: boolean; serverNow: number }
  | { status: "expired" | "cancelled"; name: string; units: string; pending: boolean; serverNow: number }
  | { status: "completed"; name: string; units: string; completedAt: number; serverNow: number }
  | { status: "blocked"; serverNow: number };

/** Text that poses as Ruma or its support, or carries a URL, address or hidden character. */
const FORBIDDEN_TEXT = [
  /(?<!\p{L})ruma(?!\p{L})/u,
  // "rumapay" and "payruma", but not "Rumaldo", "Rumania" or "Karuma".
  /(?<!\p{L})ruma(app|pay|pag|pix|banc|bank|wallet|cash|card|cart|tarjeta|money|dinero|dinheiro|cripto|crypto|coin|usdc|team|equip|admin|segur|secur|ofici|offici|ayuda|ajuda|help|verif|info|web)/u,
  /(?<!\p{L})(app|pay|pagos?|banco|bank|wallet|team|equip[oe]|oficial|official|admin)ruma(?!\p{L})/u,
  /soporte|suporte|support/,
  /:\/\/|www\.|[\p{L}\p{N}-]\.\p{L}{2,}/u,
  /0x[0-9a-f]{4,}/,
  /\p{C}/u,
];
/** Capitals that set "Ruma" apart inside a word: "RumaGo", "MiRuma". */
const RUMA_IN_CAPITALS = /(?<!\p{L})[Rr]uma\p{Lu}|\p{Ll}Ruma(?!\p{Ll})/u;
/** Invisible characters, except the variation selectors common emoji use. */
const INVISIBLE = /(?![\uFE0E\uFE0F])\p{Default_Ignorable_Code_Point}/u;

/** The length limit can cut an emoji in half: drop the loose half. */
const withoutHalfEmoji = (text: string) => text.replace(/[\uD800-\uDBFF]$/, "").trim();

/** Whether strangers can be shown this text. "blank": nothing of it is visible. */
function textProblem(text: string): "not-allowed" | "blank" | null {
  // Without accents or case, so "Sopórte" reads as "soporte".
  const plain = text.normalize("NFKD").replace(/\p{M}/gu, "");
  const folded = plain.toLowerCase();
  if (INVISIBLE.test(text) || RUMA_IN_CAPITALS.test(plain) || FORBIDDEN_TEXT.some((pattern) => pattern.test(folded))) return "not-allowed";
  return folded ? null : "blank";
}

export function linkName(raw: string): { ok: true; name: string } | { ok: false; reason: "empty" | "not-allowed" } {
  const name = withoutHalfEmoji(normalizeUsername(raw.normalize("NFC")) ?? "");
  const problem = name ? textProblem(name) : "blank";
  if (problem) return { ok: false, reason: problem === "blank" ? "empty" : problem };
  return { ok: true, name };
}

export const LINK_NOTE_MAX_LENGTH = 40;

/** What the money is for. Optional: a blank one is no note. */
export function linkNote(raw: string): { ok: true; note?: string } | { ok: false } {
  const text = raw.normalize("NFC").trim().replace(/\s+/g, " ").slice(0, LINK_NOTE_MAX_LENGTH);
  const note = withoutHalfEmoji(text);
  if (!note) return { ok: true };
  return textProblem(note) ? { ok: false } : { ok: true, note };
}

/** $1, or one cent for local tests. Production ignores the flag. */
const minUnits = () =>
  process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_REQUEST_LINKS_TEST_AMOUNTS === "true" ? 10_000n : 1_000_000n;

/** USDC units from a decimal string: $1 to $500, in whole cents. */
export function linkUnits(raw: unknown): bigint | null {
  if (typeof raw !== "string" || !/^\d+$/.test(raw)) return null;
  const units = BigInt(raw);
  const valid = units >= minUnits() && units <= 500_000_000n && units % 10_000n === 0n;
  return valid ? units : null;
}

/** What anyone holding the URL may see. Destination data goes out only while the link is open. */
export function publicLink(
  record: LinkRecord,
  { now, ownerBlocked, pending }: { now: number; ownerBlocked: boolean; pending: boolean },
): PublicLink {
  if (record.blocked || ownerBlocked) return { status: "blocked", serverNow: now };

  const basics = { name: record.name, units: record.units.toString(), serverNow: now };
  if (record.status === "completed") return { ...basics, status: "completed", completedAt: record.completedAt! };
  if (record.status === "cancelled") return { ...basics, status: "cancelled", pending };
  if (now >= record.expiresAt) return { ...basics, status: "expired", pending };

  const { address, note, salt, expiresAt } = record;
  return { ...basics, ...(note && { note }), status: "open", address, salt, expiresAt, pending };
}

/** In dollars, and saying so: in much of Latin America "$" alone means pesos. */
export function formatLinkAmount(units: bigint, language: Language): string {
  const decimals = units % 1_000_000n === 0n ? 0 : 2;
  const format = new Intl.NumberFormat(LOCALES[language], {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return `US$${format.format(Number(units) / 1e6)}`;
}
