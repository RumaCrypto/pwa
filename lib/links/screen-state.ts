import type { Address } from "viem";
import type { PendingSend } from "./pending-send";
import type { PublicLink } from "./rules";

export type OpenLink = Extract<PublicLink, { status: "open" }>;

/** "running" is a send this tab hasn't saved yet. */
export type Unresolved = PendingSend | "running";

/** When this device completed the link, in seconds. "unknown": its storage can't be read. */
export type Sent = number | "unknown" | null;

/** One member per kind, so a kind can be picked out of the union. */
type Of<Kind extends string, Data = object> = Kind extends string ? { kind: Kind } & Data : never;

export type LinkScreen =
  | Of<"loading" | "missing" | "disabled" | "blocked" | "tampered">
  /** `by`: when we will know, in ms; null if we can't say. */
  | Of<"confirming", { by: number | null }>
  | Of<"unreachable", { sent: Sent }>
  | Of<"expired" | "cancelled", { name: string }>
  | Of<"completed", { name: string; units: bigint; completedAt: number }>
  | Of<"owner" | "guest" | "ready", { link: OpenLink }>
  | Of<"short", { link: OpenLink; missing: bigint; suggested: bigint }>;

export interface LinkScreenInput {
  link: PublicLink | null;
  error: string | null;
  sending: Unresolved | null;
  sent: Sent;
  /** Null while the session loads. */
  signedIn: boolean | null;
  wallet: Address | null;
  /** Null until it is read. */
  balance: bigint | null;
  /** The server's clock minus the phone's, in ms. */
  clockOffset: number;
  now: number;
}

/** These say something about the link itself, so they beat what was read before. */
const FINAL_ERRORS = new Map<string, "missing" | "disabled" | "blocked" | "tampered">([
  ["not-found", "missing"],
  ["disabled", "disabled"],
  ["blocked", "blocked"],
  ["tampered", "tampered"],
]);

/** Room for the gas, whoever ends up covering it. */
export const GAS_ROOM = 100_000n;

/** What a balance lacks for the link, and what to add. Null when it is enough. */
export function shortfall(units: bigint, balance: bigint): { missing: bigint; suggested: bigint } | null {
  const missing = units - balance;
  return missing > 0n ? { missing, suggested: missing + GAS_ROOM } : null;
}

const MINUTE_MS = 60_000;

/** When the send has surely worked or expired, by the phone's clock. The extra minute covers the last check. */
function knownBy(sending: Unresolved, clockOffset: number, now: number): number | null {
  if (sending === "running") return null;
  const by = Math.ceil((sending.validBefore * 1_000 - clockOffset + MINUTE_MS) / MINUTE_MS) * MINUTE_MS;
  return now < by ? by : null;
}

/** The one place that decides what `/p/[id]` shows. */
export function linkScreen({ link, error, sending, sent, signedIn, wallet, balance, clockOffset, now }: LinkScreenInput): LinkScreen {
  // Money may be moving: nothing else can be claimed.
  if (sending) return { kind: "confirming", by: knownBy(sending, clockOffset, now) };
  // Without a session we don't know yet whether a send is saved.
  if (signedIn === null || (signedIn && !wallet)) return { kind: "loading" };

  const final = error === null ? undefined : FINAL_ERRORS.get(error);
  if (final) return { kind: final };
  if (!link) return error === null ? { kind: "loading" } : { kind: "unreachable", sent };

  if (link.status === "blocked") return { kind: "blocked" };
  const { name } = link;
  if (link.status === "completed") return { kind: "completed", name, units: BigInt(link.units), completedAt: link.completedAt };
  // The server may not know yet, whatever it says; a second send would only fail.
  if (typeof sent === "number") return { kind: "completed", name, units: BigInt(link.units), completedAt: sent * 1_000 };
  if (link.status !== "open") return { kind: link.status, name };
  if (now + clockOffset >= link.expiresAt) return { kind: "expired", name };

  if (!signedIn || !wallet) return { kind: "guest", link };
  if (wallet.toLowerCase() === link.address.toLowerCase()) return { kind: "owner", link };
  if (balance === null) return { kind: "loading" };
  const short = shortfall(BigInt(link.units), balance);
  return short ? { kind: "short", link, ...short } : { kind: "ready", link };
}

const OVER = new Set<LinkScreen["kind"]>(["completed", "expired", "cancelled", "missing", "blocked", "tampered", "owner"]);

/** Whether this person can no longer send to the link, so there is nothing to come back to. */
export function isOver({ kind, done, sent }: { kind: LinkScreen["kind"]; done: boolean; sent: Sent }): boolean {
  return done || typeof sent === "number" || OVER.has(kind);
}

const DELAYS_S = [3, 5, 10, 20, 30];

/** Ms to wait before check number `n`, counted from 0. */
export function nextCheckDelay(n: number): number {
  return DELAYS_S[Math.min(n, DELAYS_S.length - 1)] * 1_000;
}

const CENT = 10_000n;

/** Units in whole cents: a balance goes down, what is missing goes up. */
export function displayCents(units: bigint, towards: "down" | "up"): bigint {
  const down = units - (units % CENT);
  return towards === "up" && down < units ? down + CENT : down;
}
