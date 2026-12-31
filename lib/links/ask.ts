import type { TranslationKey } from "../i18n/translations";
import { toMoney } from "../money/amount-input";
import { draftLink, type LinkApi, type LinkDraft } from "./client";
import type { LinkFields } from "./fingerprint";
import type { OwnLink } from "./handler";
import { linkUnits, type PublicLink } from "./rules";

export type ClosedLink = Exclude<PublicLink, { status: "open" }>;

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

const isPending = (link: PublicLink) => "pending" in link && link.pending;

/** The link once it is no longer open. Null while it is, or when we couldn't tell. */
export async function closedLink(api: Pick<LinkApi, "read" | "verify">, id: string): Promise<ClosedLink | null> {
  try {
    const read = await api.read(id);
    // The server only learns of a transfer when someone asks it to check.
    const link = isPending(read) ? await api.verify(id).catch(() => read) : read;
    return link.status === "open" ? null : link;
  } catch {
    return null;
  }
}

/** Whether the list is worth reading again: one is open or being confirmed, or there is no list yet. */
export function mayChange(links: OwnLink[] | null): boolean {
  return !links || links.some((link) => link.status === "open" || isPending(link));
}

/** Open first, then the newest. */
export function sortOwnLinks(links: OwnLink[]): OwnLink[] {
  return [...links].sort((a, b) => Number(b.status === "open") - Number(a.status === "open") || b.createdAt - a.createdAt);
}
