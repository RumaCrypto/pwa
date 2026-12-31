import "server-only";
import { createPublicClient, http } from "viem";
import { base } from "viem/chains";
import { FLAGS } from "../flags";
import { guardRequest } from "../intents/guard";
import { userOwnsEmbeddedWallet, verifyPrivyToken } from "../intents/privy-server";
import { baseLinkChain } from "./chain";
import { failure, type HandlerResult, type LinkDeps } from "./handler";
import { createLinkLimiters, linksDisabled, readLinkLimits, type LinkLimiters } from "./limits";
import { errorKind, logLink } from "./log";
import { getLinkStore } from "./store";

const limits = readLinkLimits();
let limiters: Promise<LinkLimiters> | undefined;
const linkLimiters = () => (limiters ??= createLinkLimiters(limits));

// A short timeout, so a silent node doesn't use up the whole request.
const chain = baseLinkChain(
  createPublicClient({
    chain: base,
    transport: http(process.env.REQUEST_LINKS_RPC_URL || process.env.NEXT_PUBLIC_BASE_RPC_URL, { timeout: 5_000, retryCount: 2 }),
  }),
);

/** The handlers' real dependencies; null in production without Redis. */
export async function linkDeps(): Promise<LinkDeps | null> {
  const store = await getLinkStore();
  if (!store) return null;
  return {
    store,
    chain,
    limits,
    envDisabled: linksDisabled(),
    ownsWallet: userOwnsEmbeddedWallet,
    allowVerify: async () => (await linkLimiters()).verify(),
    log: logLink,
  };
}

const NO_STORE = { "Cache-Control": "no-store" };
const respond = ({ status, body }: HandlerResult) => Response.json(body, { status, headers: NO_STORE });

type Allow = (limiters: LinkLimiters) => Promise<boolean>;

async function respondWith(run: (deps: LinkDeps) => Promise<HandlerResult>, allow?: Allow): Promise<Response> {
  try {
    if (allow && !(await allow(await linkLimiters()))) return respond(failure(429, "rate-limited"));
    const deps = await linkDeps();
    return respond(deps ? await run(deps) : failure(503, "unavailable"));
  } catch (error) {
    logLink("failed", { error: errorKind(error) });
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

/** The body as JSON; null when it isn't. */
export const jsonOf = (request: Request): Promise<unknown> => request.json().catch(() => null);
export const ipOf = (request: Request) => request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
