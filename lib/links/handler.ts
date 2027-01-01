import { getAddress, isAddress, isAddressEqual, type Address, type Hex } from "viem";
import { isLanguage, type Language } from "../i18n/languages";
import { limitReads, type LinkChain } from "./chain";
import { within } from "./deadline";
import { isLinkId, matchesLinkId } from "./fingerprint";
import type { LinkLimits } from "./limits";
import { logFailure, shortId, stopwatch, watch, type LinkLog } from "./log";
import { linkName, linkNote, linkUnits, publicLink, type LinkRecord, type PublicLink } from "./rules";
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
  log: LinkLog;
}

export type HandlerResult = { status: number; body: Record<string, unknown> };
/** The note stays on the person's own list after the link closes. */
export type OwnLink = PublicLink & { id: string; createdAt: number; note?: string };

export type LinkErrorCode =
  | "disabled" | "not-found" | "invalid" | "name-not-allowed" | "note-not-allowed" | "not-your-wallet" | "open-limit" | "daily-limit"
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

/** Anything unexpected becomes a 503 without detail. `took` gives the ms so far. */
async function answer(deps: LinkDeps, link: string | null, run: (took: () => number) => Promise<HandlerResult>): Promise<HandlerResult> {
  try {
    return await run(stopwatch());
  } catch (error) {
    if (error instanceof Refusal) return error.result;
    logFailure(deps.log, error, link);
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
const owned = (id: string, snapshot: LinkSnapshot): OwnLink => {
  const { createdAt, note } = snapshot.record;
  const link = shown(snapshot);
  return { ...link, ...(note && link.status !== "blocked" && { note }), id, createdAt };
};

const isOpen = ({ record, now }: LinkSnapshot) => record.status === "open" && now < record.expiresAt;
const hasExpired = (attempt: LinkAttempt, now: number) => now / 1_000 > attempt.validBefore;

type Outcome = "paid" | "dead" | null;
type Head = Awaited<ReturnType<LinkChain["head"]>>;

/**
 * Checks each attempt on Base by itself and saves what it learns: a payment
 * completes the link, a dead attempt goes. Null means "we don't know".
 * "paid" holds even if saving it failed.
 */
function settle(id: string, record: LinkRecord, attempts: LinkAttempt[], deps: LinkDeps): Promise<Outcome[]> {
  return Promise.all(attempts.map((attempt) => settleOne(id, record, attempt, deps)));
}

async function settleOne(id: string, record: LinkRecord, attempt: LinkAttempt, deps: LinkDeps): Promise<Outcome> {
  const link = shortId(id);
  const took = stopwatch();
  let outcome: Outcome = null;
  try {
    const result = await watch(deps.log, "chain_error", { op: "resolve", link }, () =>
      resolveAttempt(deps.chain, { id, address: record.address, units: record.units }, attempt),
    );
    const ms = took();
    if (result.kind === "pending") return null;
    outcome = result.kind;
    if (result.kind === "paid") await complete(id, result, [attempt], ms, deps);
    else if (await deps.store.dropAttempt(id, attempt)) deps.log("dropped", { link, ms });
  } catch (error) {
    logFailure(deps.log, error, id);
  }
  return outcome;
}

/** Whoever is sending waits for this. Finding a payment takes some 25 reads, one after another. */
const OTHERS_CHECK_MS = 8_000;
/** One per attempt, and room for four such searches. */
const OTHERS_READS = 120;

/**
 * Whether another wallet's attempt already paid. Any doubt is "no": a signature
 * someone never gave must not lock the link for everyone else.
 */
async function paidByOther(id: string, record: LinkRecord, others: LinkAttempt[], head: Head, deps: LinkDeps): Promise<boolean> {
  if (others.length === 0 || !(await deps.allowVerify())) return false;
  const chain = { ...limitReads(deps.chain, OTHERS_READS), head: async () => head };
  const outcomes = await watch(deps.log, "chain_error", { op: "addAttempt", link: shortId(id) }, () =>
    within(OTHERS_CHECK_MS, settle(id, record, others, { ...deps, chain })),
  ).catch((): Outcome[] => []);
  return outcomes.includes("paid");
}

/** Logs only if this call is the one that completed it. `ms`: what the check on Base took. */
async function complete(id: string, paid: { txHash: Hex; paidAt: number }, [attempt, ...others]: LinkAttempt[], ms: number, deps: LinkDeps): Promise<void> {
  if (!(await deps.store.complete(id, paid))) return;
  // With several, which one paid isn't known. Never negative: an earlier attempt of the same wallet may have paid.
  const seconds = others.length === 0 ? { seconds: Math.max(0, paid.paidAt - attempt.createdAt) } : {};
  deps.log("completed", { link: shortId(id), ...seconds, ms });
}

export function createLink(body: unknown, userId: string, deps: LinkDeps): Promise<HandlerResult> {
  return answer(deps, null, async (took) => {
    await requireOn(deps);
    const { id, units: rawUnits, name: rawName, note: rawNote = "", address: rawAddress, salt, language } = fieldsOf(body);
    const units = linkUnits(rawUnits);
    if (
      !isLinkId(id) || units === null || typeof rawName !== "string" || typeof rawNote !== "string" ||
      typeof rawAddress !== "string" || !isAddress(rawAddress, { strict: false }) ||
      !isBytes32(salt) || typeof language !== "string" || !isLanguage(language)
    ) return failure(400, "invalid");

    const named = linkName(rawName);
    if (!named.ok) return failure(400, named.reason === "empty" ? "invalid" : "name-not-allowed");
    const noted = linkNote(rawNote);
    if (!noted.ok) return failure(400, "note-not-allowed");
    const fields = { address: getAddress(rawAddress), units, name: named.name, ...(noted.note && { note: noted.note }), salt };
    if (!matchesLinkId(id, fields)) return failure(400, "invalid");
    if (!(await deps.ownsWallet(userId, fields.address))) return failure(403, "not-your-wallet");

    const result = await deps.store.create({ id, userId, language, ...fields }, deps.limits);
    if (result === "blocked") return failure(403, "blocked");
    if (result === "taken") return failure(409, "invalid");
    if (result === "open-limit" || result === "daily-limit") {
      deps.log("limited", { limit: result === "open-limit" ? "open" : "daily" });
      return failure(409, result);
    }
    if (result === "created") deps.log("created", { link: shortId(id), ms: took() });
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

/** Never asks Base: links open even when it is slow. `opening`: the page's first read, not one of its checks. */
export function readLink(id: string, deps: LinkDeps, opening = false): Promise<HandlerResult> {
  return answer(deps, id, async (took) => {
    await requireOn(deps);
    const link = shown(await load(id, deps));
    if (opening) deps.log("opened", { link: shortId(id), ms: took() });
    if (opening && link.status === "expired") deps.log("expired_seen", { link: shortId(id) });
    return ok({ link });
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
    if (!(error instanceof Refusal)) logFailure(deps.log, error, id);
    return null;
  }
}

export function registerAttempt(id: string, body: unknown, userId: string, deps: LinkDeps): Promise<HandlerResult> {
  return answer(deps, id, async (took) => {
    await requireOn(deps);
    const { wallet: rawWallet } = fieldsOf(body);
    if (typeof rawWallet !== "string" || !isAddress(rawWallet, { strict: false })) return failure(400, "invalid");
    const wallet = getAddress(rawWallet);

    const snapshot = await load(id, deps);
    const { record, attempts, now } = snapshot;
    const link = shortId(id);
    if (record.blocked || snapshot.ownerBlocked) return failure(403, "blocked");
    if (!isOpen(snapshot)) return failure(409, "closed");
    if (isAddressEqual(record.address, wallet)) return failure(400, "own-link");
    if (!(await deps.ownsWallet(userId, wallet))) return failure(403, "not-your-wallet");

    let old = attempts.find((attempt) => attempt.wallet === wallet);
    if (old && hasExpired(old, now)) {
      const [outcome] = await settle(id, record, [old], deps);
      if (outcome === "paid") return failure(409, "closed");
      // It may have paid: don't start another one.
      if (outcome === null) return failure(503, "unavailable");
      old = undefined;
    }

    const head = await watch(deps.log, "chain_error", { op: "head", link }, () => deps.chain.head());
    // This also makes room on a full link, by dropping the dead ones.
    const others = attempts.filter((attempt) => attempt.wallet !== wallet);
    if (await paidByOther(id, record, others, head, deps)) return failure(409, "closed");

    const added = await deps.store.addAttempt(id, { wallet, fromBlock: head.number });
    // Asking again while an attempt lasts only renews it.
    if (added.ok && !old) deps.log("attempt", { link, ms: took() });
    if (added.ok) return ok({ validBefore: added.attempt.validBefore, fromBlock: added.attempt.fromBlock.toString() });
    if (added.reason === "missing") return failure(404, "not-found");
    if (added.reason === "blocked") return failure(403, "blocked");
    if (added.reason === "closed") return failure(409, "closed");
    deps.log("limited", { link, limit: "pending" });
    return failure(409, "busy");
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
  const took = stopwatch();
  try {
    const link = { id, address: record.address, units: record.units };
    const result = await watch(deps.log, "chain_error", { op: "hash", link: shortId(id) }, () =>
      checkHash(deps.chain, link, attempts.map((attempt) => attempt.wallet), hash),
    );
    if (result.kind === "unseen") return null;
    if (result.kind === "paid") await complete(id, result, attempts, took(), deps);
    return result.kind;
  } catch (error) {
    logFailure(deps.log, error, id);
    return null;
  }
}

const CANCEL_CHECK_MS = 20_000;

/** Cancels even if Base doesn't answer: a payment found later still completes the link. */
export function cancelLink(id: string, userId: string, deps: LinkDeps): Promise<HandlerResult> {
  return answer(deps, id, async (took) => {
    const snapshot = await load(id, deps);
    if (snapshot.record.userId !== userId) return failure(404, "not-found");
    if (isOpen(snapshot) && snapshot.attempts.length > 0 && (await deps.allowVerify())) {
      // Out of time is like Base not answering; `settle` itself never throws.
      await watch(deps.log, "chain_error", { op: "cancel", link: shortId(id) }, () =>
        within(CANCEL_CHECK_MS, settle(id, snapshot.record, snapshot.attempts, deps)),
      ).catch(() => {});
    }
    const result = await deps.store.cancel(id, userId);
    // The store says "cancelled" for one that already was.
    if (result === "cancelled" && snapshot.record.status === "open") deps.log("cancelled", { link: shortId(id), ms: took() });
    return ok({ link: shown(await load(id, deps)) });
  });
}
