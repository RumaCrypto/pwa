import { FLAGS } from "../flags";
import { CURRENCIES, type CurrencyCode } from "../money/currencies";
import { isLinkId } from "./fingerprint";
import { deviceStorage, type SendStorage } from "./pending-send";
import { linkName, linkUnits } from "./rules";
import { displayCents, GAS_ROOM, shortfall, type OpenLink } from "./screen-state";

/** The link to come back to after signing up or adding money. Only what the link itself shows. */
export interface PendingLink {
  id: string;
  /** The name on the link, not the one in this person's contacts. */
  name: string;
  units: string;
  /** In ms, by this phone's clock. */
  until: number;
  /** Open it right after signing in. */
  resume: boolean;
  /** USDC units to add. */
  suggested?: string;
  /** USDC units to have on top of the link's amount, when only the gas was missing. */
  gas?: string;
}

/** Null when the browser blocks it. Nothing here throws: without storage there is just no reminder. */
type LinkStorage = SendStorage | null;

const KEY = "ruma:pending-link";
const DAY_MS = 24 * 60 * 60 * 1_000;

function safely<T>(run: () => T): T | null {
  try {
    return run();
  } catch {
    return null;
  }
}

const isAmount = (value: unknown) => value === undefined || (typeof value === "string" && /^[1-9]\d{0,11}$/.test(value));

/** What is saved, only if every field is valid. */
function parse(storage: LinkStorage): PendingLink | null {
  const link = safely(() => JSON.parse(storage?.getItem(KEY) ?? "null") as Partial<PendingLink> | null);
  if (!link || !isLinkId(link.id) || typeof link.name !== "string" || typeof link.resume !== "boolean") return null;
  const { id, name, units, until, resume, suggested, gas } = link;
  const named = linkName(name);
  if (!named.ok || named.name !== name || linkUnits(units) === null || !Number.isSafeInteger(until)) return null;
  if (!isAmount(suggested) || !isAmount(gas)) return null;
  return { id, name, units: units!, until: until!, resume, ...(suggested && { suggested }), ...(gas && { gas }) };
}

/** Holds one link: the last. */
export function rememberLink(storage: LinkStorage, link: PendingLink): void {
  // An older link must not take the place of one that didn't fit.
  if (safely(() => (storage?.setItem(KEY, JSON.stringify(link)), true)) === null) forgetLink(storage);
}

/** Deletes what is expired or invalid. */
export function readPendingLink(storage: LinkStorage, now: number): PendingLink | null {
  const link = parse(storage);
  if (link && now < link.until) return link;
  forgetLink(storage);
  return null;
}

/** With an id, only if that is the link saved. */
export function forgetLink(storage: LinkStorage, id?: string): void {
  if (id === undefined || parse(storage)?.id === id) safely(() => storage?.removeItem(KEY));
}

/** Where to go after signing in. Only reads: React may ask twice. */
export function resumePath(storage: LinkStorage, now: number): string {
  const link = parse(storage);
  return link?.resume && now < link.until ? `/p/${link.id}` : "/home";
}

/** The link was opened with a session, so the next sign-in goes home. */
export function markResumed(storage: LinkStorage, id: string): void {
  const link = parse(storage);
  if (link?.id === id && link.resume) rememberLink(storage, { ...link, resume: false });
}

/** For the sign-in screen: whoever signs in next may be someone else. */
export function forgetUnlessResuming(storage: LinkStorage): void {
  if (!parse(storage)?.resume) forgetLink(storage);
}

export function afterSignIn(): string {
  return FLAGS.requestLinks ? resumePath(deviceStorage(), Date.now()) : "/home";
}

export function pendingLinkFor(
  id: string,
  { name, units, expiresAt }: OpenLink,
  { now, clockOffset, resume, suggested, gas }: { now: number; clockOffset: number; resume: boolean; suggested?: bigint; gas?: bigint },
): PendingLink {
  const until = Math.min(now + DAY_MS, expiresAt - clockOffset);
  return { id, name, units, until, resume, ...(suggested && { suggested: suggested.toString() }), ...(gas && { gas: gas.toString() }) };
}

/** What to add when the balance covers the link but not its gas. */
export function gasTopUp(units: bigint, balance: bigint | null, needed: bigint): { gas: bigint; suggested: bigint } {
  const gas = needed > GAS_ROOM ? needed : GAS_ROOM;
  const rest = balance === null ? gas : units + gas - balance;
  // A balance that changed meanwhile still gets a suggestion.
  return { gas, suggested: rest > 0n ? rest : gas };
}

/** `missing` is 0 when only the gas is. */
export interface TopUp {
  missing: bigint;
  suggested: bigint;
}

/** What to add with today's balance, or as it was saved when that can't be read. */
export function topUpFor({ units, suggested, gas }: PendingLink, balance: bigint | null): TopUp | null {
  if (balance !== null) {
    const short = shortfall(BigInt(units), balance);
    if (short || !gas) return short;
    const rest = BigInt(units) + BigInt(gas) - balance;
    return rest > 0n ? { missing: 0n, suggested: rest } : null;
  }
  const saved = BigInt(suggested ?? 0);
  if (gas) return saved > 0n ? { missing: 0n, suggested: saved } : null;
  return saved > GAS_ROOM ? { missing: saved - GAS_ROOM, suggested: saved } : null;
}

const RATE_SCALE = 1_000_000_000n;

/** USDC units as a keypad amount in local currency, rounded up. */
export function suggestedDraft(suggested: bigint, rate: number, currency: CurrencyCode): string {
  if (!Number.isFinite(rate) || rate <= 0) return "";
  const { decimals } = CURRENCIES[currency];
  const minor = 10n ** BigInt(decimals);
  // Nobody transfers cents of a currency worth this little.
  const step = rate >= 100 ? minor : 1n;
  const scaled = displayCents(suggested, "up") * BigInt(Math.ceil(rate * Number(RATE_SCALE))) * minor;
  const per = 1_000_000n * RATE_SCALE * step;
  const amount = ((scaled + per - 1n) / per) * step;
  const whole = (amount / minor).toString();
  return step === minor ? whole : `${whole}.${(amount % minor).toString().padStart(decimals, "0")}`;
}
