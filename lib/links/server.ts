import "server-only";
import { createPublicClient, http } from "viem";
import { base } from "viem/chains";
import { FLAGS } from "../flags";
import { buildLimiter, guardRequest } from "../intents/guard";
import { userOwnsEmbeddedWallet, verifyPrivyToken } from "../intents/privy-server";
import { createBriefMemory } from "./brief-memory";
import { baseLinkChain } from "./chain";
import { within } from "./deadline";
import { isLinkId } from "./fingerprint";
import { failure, previewLink, type HandlerResult, type LinkDeps, type LinkPreviewData } from "./handler";
import { createLinkLimiters, linksDisabled, readLinkLimits, type LinkLimiters } from "./limits";
import { logFailure, logLink, shortId, watch, type LogFields } from "./log";
import { getLinkStore, type LinkStore } from "./store";

const limits = readLinkLimits();
let limiters: Promise<LinkLimiters> | undefined;
const linkLimiters = () =>
  (limiters ??= createLinkLimiters(limits, buildLimiter, (limit, id) =>
    logLink("limited", { limit, ...(id ? { link: shortId(id) } : {}) }),
  ));

/** node-redis retries a lost connection forever, so each wait on Redis has its own end. */
const REDIS_MS = 4_000;

const redisStep = <T>(op: NonNullable<LogFields["op"]>, run: () => Promise<T>): Promise<T> =>
  watch(logLink, "redis_error", { op }, () => within(REDIS_MS, run()));

/** A command that ran out of time may still run later: every one is safe to repeat. */
function bounded(store: LinkStore): LinkStore {
  const bound =
    <A extends unknown[], R>(op: keyof LinkStore, command: (...args: A) => Promise<R>) =>
    (...args: A) =>
      redisStep(op, () => command(...args));
  return {
    create: bound("create", store.create),
    get: bound("get", store.get),
    list: bound("list", store.list),
    addAttempt: bound("addAttempt", store.addAttempt),
    dropAttempt: bound("dropAttempt", store.dropAttempt),
    cancel: bound("cancel", store.cancel),
    complete: bound("complete", store.complete),
    claimVerify: bound("claimVerify", store.claimVerify),
    disabled: bound("disabled", store.disabled),
  };
}

// Each call waits up to 5 s, three times. A check makes many calls, so this does not bound a request.
const chain = baseLinkChain(
  createPublicClient({
    chain: base,
    transport: http(process.env.REQUEST_LINKS_RPC_URL || process.env.NEXT_PUBLIC_BASE_RPC_URL, { timeout: 5_000, retryCount: 2 }),
  }),
);

/** The handlers' real dependencies; null in production without Redis. */
export async function linkDeps(): Promise<LinkDeps | null> {
  const store = await redisStep("connect", getLinkStore);
  if (!store) return null;
  return {
    store: bounded(store),
    chain,
    limits,
    envDisabled: linksDisabled(),
    ownsWallet: userOwnsEmbeddedWallet,
    allowVerify: () => redisStep("limit", async () => (await linkLimiters()).verify()),
    log: logLink,
  };
}

/** The same, with its checks on Base counted for this IP too. */
export const checkingFrom = (ip: string, deps: LinkDeps): LinkDeps => ({
  ...deps,
  allowVerify: () => redisStep("limit", async () => (await linkLimiters()).verify(ip)),
});

const NO_STORE = { "Cache-Control": "no-store" };
const respond = ({ status, body }: HandlerResult) => Response.json(body, { status, headers: NO_STORE });

type Allow = (limiters: LinkLimiters) => Promise<boolean>;

async function respondWith(run: (deps: LinkDeps) => Promise<HandlerResult>, allow?: Allow): Promise<Response> {
  try {
    if (allow && !(await redisStep("limit", async () => allow(await linkLimiters())))) return respond(failure(429, "rate-limited"));
    const deps = await linkDeps();
    return respond(deps ? await run(deps) : failure(503, "unavailable"));
  } catch (error) {
    logFailure(logLink, error);
    return respond(failure(503, "unavailable"));
  }
}

/** For routes anyone can call. */
export async function linkRoute(run: (deps: LinkDeps) => Promise<HandlerResult>, allow?: Allow): Promise<Response> {
  return FLAGS.requestLinks ? respondWith(run, allow) : respond(failure(404, "not-found"));
}

/** For routes that need a session. */
export async function linkUserRoute(
  request: Request,
  run: (deps: LinkDeps, userId: string) => Promise<HandlerResult>,
  allow?: (limiters: LinkLimiters, userId: string) => Promise<boolean>,
): Promise<Response> {
  if (!FLAGS.requestLinks) return respond(failure(404, "not-found"));
  const caller = await guardRequest(request, { config: { authRequired: true, rateLimit: null }, verify: verifyPrivyToken, limiter: null });
  if (caller instanceof Response) {
    return caller.status === 503 ? respond(failure(503, "unavailable")) : respond({ status: caller.status, body: await caller.json() });
  }
  const userId = caller.userId!;
  return respondWith((deps) => run(deps, userId), allow && ((limiters) => allow(limiters, userId)));
}

const previews = createBriefMemory<Promise<LinkPreviewData | null>>(5_000, 500);

/** What the chat preview may say. Never throws. A robot that repeats it costs one read every few seconds. */
export async function readPreview(id: string): Promise<LinkPreviewData | null> {
  return FLAGS.requestLinks && isLinkId(id) ? previews(id, () => loadPreview(id)) : null;
}

/** All its steps share one wait. */
async function loadPreview(id: string): Promise<LinkPreviewData | null> {
  const read = async () => {
    const deps = await linkDeps();
    return deps && previewLink(id, deps);
  };
  return redisStep("preview", read).catch(() => null);
}

/** The body as JSON; null when it isn't. */
export const jsonOf = (request: Request): Promise<unknown> => request.json().catch(() => null);
