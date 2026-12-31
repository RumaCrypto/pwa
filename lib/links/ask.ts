import type { TranslationKey } from "../i18n/translations";
import { toMoney } from "../money/amount-input";
import { draftLink, type LinkDraft } from "./client";
import type { LinkFields } from "./fingerprint";
import type { OwnLink } from "./handler";
import { linkUnits } from "./rules";

/** The amount /qr hands over; anything else starts empty. */
export function amountFromQuery(raw: string | null): string {
  return raw !== null && /^\d{1,3}(\.\d{1,2})?$/.test(raw) ? raw : "";
}

export type AskAmount = { ok: true; units: bigint } | { ok: false; reason: "empty" | "low" | "high" };

const UNITS_PER_CENT = 10_000n;

/** A keypad amount as exact USDC units, or why it can't be asked for. */
export function askUnits(draft: string): AskAmount {
  const cents = toMoney(draft, "USD").amount;
  if (cents === 0n) return { ok: false, reason: "empty" };
  const units = linkUnits((cents * UNITS_PER_CENT).toString());
  if (units !== null) return { ok: true, units };
  return { ok: false, reason: cents < 100n ? "low" : "high" };
}

/** Same data, same draft: retrying never makes a second link. A used one gets a new salt. */
export function keepDraft(previous: LinkDraft | null, input: Omit<LinkFields, "salt">, links: OwnLink[] = []): LinkDraft {
  if (!previous) return draftLink(input);
  const used = links.some((link) => link.id === previous.id && link.status !== "open");
  return !used && draftLink({ ...input, salt: previous.fields.salt }).id === previous.id ? previous : draftLink(input);
}

const ERROR_KEYS = new Map<string, TranslationKey>([
  ["network", "links.error.network"],
  ["signed-out", "links.error.signedOut"],
  ["open-limit", "links.error.openLimit"],
  ["daily-limit", "links.error.dailyLimit"],
  ["rate-limited", "links.error.rateLimited"],
  ["disabled", "links.error.disabled"],
  ["blocked", "links.error.blocked"],
  ["name-not-allowed", "links.name.notAllowed"],
  ["not-your-wallet", "links.error.notYourWallet"],
  ["tampered", "links.tampered"],
]);

/** What to tell someone whose link could not be made. */
export function askErrorKey(code: string): TranslationKey {
  return ERROR_KEYS.get(code) ?? "links.error.create";
}

/** Closing the share menu is a choice; anything else needs another way to share. */
export function shareFailure(error: unknown): "cancelled" | "blocked" {
  return (error as { name?: unknown } | null)?.name === "AbortError" ? "cancelled" : "blocked";
}

/** Open first, then the newest. */
export function sortOwnLinks(links: OwnLink[]): OwnLink[] {
  return [...links].sort((a, b) => Number(b.status === "open") - Number(a.status === "open") || b.createdAt - a.createdAt);
}
