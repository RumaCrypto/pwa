import { getAddress, isAddress, isAddressEqual, type Address, type Hex } from "viem";
import { isLanguage, type Language } from "../i18n/languages";
import type { LinkChain } from "./chain";
import { within } from "./deadline";
import { isLinkId, matchesLinkId } from "./fingerprint";
import type { LinkLimits } from "./limits";
import { errorKind, shortId, type LogFields } from "./log";
import { linkName, linkUnits, publicLink, type LinkRecord, type PublicLink } from "./rules";
import type { LinkAttempt, LinkSnapshot, LinkStore } from "./store";
import { checkHash, resolveAttempt } from "./verify";

export interface LinkDeps {
  store: LinkStore;
  chain: LinkChain;
  limits: LinkLimits;
  /** Off by environment variable; the store holds the other switch. */
  envDisabled: boolean;
  ownsWallet(userId: string, address: Address): Promise<boolean>;
  /** The total cap on checks against Base. */
  allowVerify(): Promise<boolean>;
  log(event: string, fields?: LogFields): void;
}

export type HandlerResult = { status: number; body: Record<string, unknown> };
export type OwnLink = PublicLink & { id: string; createdAt: number };

export type LinkErrorCode =
  | "disabled" | "not-found" | "invalid" | "name-not-allowed" | "not-your-wallet" | "open-limit" | "daily-limit"
  | "closed" | "blocked" | "own-link" | "busy" | "rate-limited" | "unavailable" | "tampered";

export const failure = (status: number, error: LinkErrorCode): HandlerResult => ({ status, body: { error } });
const ok = (body: Record<string, unknown>, status = 200): HandlerResult => ({ status, body });

/** An expected failure, thrown to end the request. */
class Refusal extends Error {
  constructor(readonly result: HandlerResult) {
    super("refused");
  }
}
const refuse = (status: number, error: LinkErrorCode): never => {
  throw new Refusal(failure(status, error));
};

/** Anything unexpected becomes a 503 without detail. */
async function answer(deps: LinkDeps, link: string | null, run: () => Promise<HandlerResult>): Promise<HandlerResult> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof Refusal) return error.result;
    deps.log("failed", { ...(link ? { link: shortId(link) } : {}), error: errorKind(error) });
    return failure(503, "unavailable");
  }
}

async function requireOn(deps: LinkDeps) {
  if (deps.envDisabled || (await deps.store.disabled())) refuse(503, "disabled");
}

/** Not viem's `size`: it takes 63 digits as 32 bytes. */
const isBytes32 = (value: unknown): value is Hex => typeof value === "string" && /^0x[0-9a-f]{64}$/i.test(value);
const fieldsOf = (body: unknown) => (body ?? {}) as Record<string, unknown>;

/** Whether the stored data still matches its id; alerts when it doesn't. */
function intact(id: string, { record, unreadable }: LinkSnapshot, deps: LinkDeps): boolean {
  if (!unreadable && matchesLinkId(id, record)) return true;
  deps.log("tampered", { link: shortId(id) });
  return false;
}

async function load(id: string, deps: LinkDeps): Promise<LinkSnapshot> {
  const snapshot = (isLinkId(id) ? await deps.store.get(id) : null) ?? refuse(404, "not-found");
  if (!intact(id, snapshot, deps)) refuse(409, "tampered");
  return snapshot;
}

const shown = ({ record, ownerBlocked, attempts, now }: LinkSnapshot): PublicLink =>
  publicLink(record, { now, ownerBlocked, pending: attempts.length > 0 });
const owned = (id: string, snapshot: LinkSnapshot): OwnLink => ({ ...shown(snapshot), id, createdAt: snapshot.record.createdAt });

const isOpen = ({ record, now }: LinkSnapshot) => record.status === "open" && now < record.expiresAt;
const hasExpired = (attempt: LinkAttempt, now: number) => now / 1_000 > attempt.validBefore;

/**
 * Checks each attempt on Base by itself and saves what it learns: a payment
 * completes the link, a dead attempt goes. Null means "we don't know".
 */
function settle(id: string, record: LinkRecord, attempts: LinkAttempt[], deps: LinkDeps): Promise<("paid" | "dead" | null)[]> {
  return Promise.all(
    attempts.map(async (attempt) => {
      try {
        const result = await resolveAttempt(deps.chain, { id, address: record.address, units: record.units }, attempt);
        if (result.kind === "pending") return null;
        if (result.kind === "paid") await deps.store.complete(id, result);
        else await deps.store.dropAttempt(id, attempt);
        return result.kind;
      } catch (error) {
        deps.log("attempt_unresolved", { link: shortId(id), error: errorKind(error) });
        return null;
      }
    }),
  );
}

export function createLink(body: unknown, userId: string, deps: LinkDeps): Promise<HandlerResult> {
  return answer(deps, null, async () => {
    await requireOn(deps);
    const { id, units: rawUnits, name: rawName, address: rawAddress, salt, language } = fieldsOf(body);
    const units = linkUnits(rawUnits);
    if (
      !isLinkId(id) || units === null || typeof rawName !== "string" ||
      typeof rawAddress !== "string" || !isAddress(rawAddress, { strict: false }) ||
      !isBytes32(salt) || typeof language !== "string" || !isLanguage(language)
    ) return failure(400, "invalid");

    const named = linkName(rawName);
    if (!named.ok) return failure(400, named.reason === "empty" ? "invalid" : "name-not-allowed");
    const fields = { address: getAddress(rawAddress), units, name: named.name, salt };
    if (!matchesLinkId(id, fields)) return failure(400, "invalid");
    if (!(await deps.ownsWallet(userId, fields.address))) return failure(403, "not-your-wallet");

    const result = await deps.store.create({ id, userId, language, ...fields }, deps.limits);
    if (result === "blocked") return failure(403, "blocked");
    if (result === "taken") return failure(409, "invalid");
    if (result === "open-limit" || result === "daily-limit") return failure(409, result);
    return ok({ link: owned(id, await load(id, deps)) }, result === "created" ? 201 : 200);
  });
}

export function listLinks(userId: string, deps: LinkDeps): Promise<HandlerResult> {
  return answer(deps, null, async () => {
    const snapshots = await deps.store.list(userId);
    // One altered link must not hide the others.
    const links = snapshots.filter((each) => intact(each.record.id, each, deps)).map((each) => owned(each.record.id, each));
    return ok({ links });
  });
}

/** Never asks Base: links open even when it is slow. */
export function readLink(id: string, deps: LinkDeps): Promise<HandlerResult> {
  return answer(deps, id, async () => {
    await requireOn(deps);
    return ok({ link: shown(await load(id, deps)) });
  });
}

export interface LinkPreviewData {
  link: PublicLink;
  /** The one it was made in. */
  language: Language;
}

/** For the chat preview: only reads the store. Null for anything that can't be shown. */
export async function previewLink(id: string, deps: LinkDeps): Promise<LinkPreviewData | null> {
  try {
    await requireOn(deps);
    const snapshot = await load(id, deps);
    const { language } = snapshot.record;
    // The id doesn't cover it.
    return isLanguage(language) ? { link: shown(snapshot), language } : null;
  } catch (error) {
    if (!(error instanceof Refusal)) deps.log("failed", { link: shortId(id), error: errorKind(error) });
    return null;
  }
}

export function registerAttempt(id: string, body: unknown, userId: string, deps: LinkDeps): Promise<HandlerResult> {
  return answer(deps, id, async () => {
    await requireOn(deps);
    const { wallet: rawWallet } = fieldsOf(body);
    if (typeof rawWallet !== "string" || !isAddress(rawWallet, { strict: false })) return failure(400, "invalid");
    const wallet = getAddress(rawWallet);

    const snapshot = await load(id, deps);
    const { record, attempts, now } = snapshot;
    if (record.blocked || snapshot.ownerBlocked) return failure(403, "blocked");
    if (!isOpen(snapshot)) return failure(409, "closed");
    if (isAddressEqual(record.address, wallet)) return failure(400, "own-link");
    if (!(await deps.ownsWallet(userId, wallet))) return failure(403, "not-your-wallet");

    const old = attempts.find((attempt) => attempt.wallet === wallet);
    if (old && hasExpired(old, now)) {
      const [outcome] = await settle(id, record, [old], deps);
      if (outcome === "paid") return failure(409, "closed");
      // It may have paid: don't start another one.
      if (outcome === null) return failure(503, "unavailable");
    }

    const { number: fromBlock } = await deps.chain.head();
    let added = await deps.store.addAttempt(id, { wallet, fromBlock });
    if (!added.ok && added.reason === "full") {
      await settle(id, record, attempts.filter((attempt) => hasExpired(attempt, now)), deps);
      added = await deps.store.addAttempt(id, { wallet, fromBlock });
    }
    if (added.ok) return ok({ validBefore: added.attempt.validBefore, fromBlock: added.attempt.fromBlock.toString() });
    if (added.reason === "missing") return failure(404, "not-found");
    if (added.reason === "blocked") return failure(403, "blocked");
    return failure(409, added.reason === "full" ? "busy" : "closed");
  });
}

/** Trusts the network, never the caller, so it needs no session. Works while links are off. */
export function verifyLink(id: string, body: unknown, deps: LinkDeps): Promise<HandlerResult> {
  return answer(deps, id, async () => {
    const hash = fieldsOf(body).hash ?? null;
    if (hash !== null && !isBytes32(hash)) return failure(400, "invalid");

    const snapshot = await load(id, deps);
    const { record, attempts } = snapshot;
    const stored = ok({ link: shown(snapshot) });
    if (record.status === "completed") return stored;
    if (attempts.length === 0) return hash ? failure(400, "invalid") : stored;
    if (!(await deps.store.claimVerify(id)) || !(await deps.allowVerify())) return stored;

    const byHash = hash && (await settleHash(id, record, attempts, hash, deps));
    // A wrong hash must not hide a real payment.
    if (byHash !== "paid") await settle(id, record, attempts, deps);
    const after = await load(id, deps);
    if (byHash === "mismatch" && after.record.status !== "completed") return failure(400, "invalid");
    return ok({ link: shown(after) });
  });
}

/** Like `settle`, for the transaction the phone reported. */
async function settleHash(id: string, record: LinkRecord, attempts: LinkAttempt[], hash: Hex, deps: LinkDeps): Promise<"paid" | "mismatch" | null> {
  try {
    const link = { id, address: record.address, units: record.units };
    const result = await checkHash(deps.chain, link, attempts.map((attempt) => attempt.wallet), hash);
    if (result.kind === "unseen") return null;
    if (result.kind === "paid") await deps.store.complete(id, result);
    return result.kind;
  } catch (error) {
    deps.log("attempt_unresolved", { link: shortId(id), error: errorKind(error) });
    return null;
  }
}

const CANCEL_CHECK_MS = 20_000;

/** Cancels even if Base doesn't answer: a payment found later still completes the link. */
export function cancelLink(id: string, userId: string, deps: LinkDeps): Promise<HandlerResult> {
  return answer(deps, id, async () => {
    const snapshot = await load(id, deps);
    if (snapshot.record.userId !== userId) return failure(404, "not-found");
    if (isOpen(snapshot) && snapshot.attempts.length > 0 && (await deps.allowVerify())) {
      // Out of time is like Base not answering; `settle` itself never throws.
      await within(CANCEL_CHECK_MS, settle(id, snapshot.record, snapshot.attempts, deps)).catch((error: unknown) =>
        deps.log("attempt_unresolved", { link: shortId(id), error: errorKind(error) }),
      );
    }
    await deps.store.cancel(id, userId);
    return ok({ link: shown(await load(id, deps)) });
  });
}
