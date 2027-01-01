import { getAddress, type Address, type Hex } from "viem";
import type { GetToken } from "../fees/buy-fee-client";
import type { Language } from "../i18n/languages";
import { within } from "./deadline";
import { linkIdFor, matchesLinkId, newSalt, type LinkFields } from "./fingerprint";
import type { LinkErrorCode, OwnLink } from "./handler";
import { linkName, linkNote, type PublicLink } from "./rules";

/** The server's codes, plus the ones only the phone can tell. */
export type LinkClientCode = LinkErrorCode | "network" | "signed-out";

export class LinkApiError extends Error {
  constructor(readonly code: LinkClientCode | (string & {})) {
    super(code);
    this.name = "LinkApiError";
  }
}

export interface LinkDraft {
  id: string;
  fields: LinkFields;
}

/** The phone computes the id, so the URL it shares can't be swapped by the server. */
export function draftLink({ address, units, name, note, salt = newSalt() }: Omit<LinkFields, "salt"> & { salt?: Hex }): LinkDraft {
  const named = linkName(name);
  if (!named.ok) throw new LinkApiError("name-not-allowed");
  const noted = linkNote(note ?? "");
  if (!noted.ok) throw new LinkApiError("note-not-allowed");
  const fields = { address: getAddress(address), units, name: named.name, ...(noted.note && { note: noted.note }), salt };
  return { id: linkIdFor(fields), fields };
}

export function linkUrl(origin: string, id: string): string {
  return `${origin}/p/${id}`;
}

/** Whether an open link still says what its id says. The others carry nothing to send to. */
function intact(id: string, link: PublicLink): boolean {
  if (link.status !== "open") return true;
  const { address, units, name, note, salt } = link;
  try {
    return matchesLinkId(id, { address, units: BigInt(units), name, note, salt });
  } catch {
    return false;
  }
}

function checked(id: string, { link }: { link?: PublicLink }): PublicLink {
  if (!link) throw new LinkApiError("unavailable");
  if (!intact(id, link)) throw new LinkApiError("tampered");
  return link;
}

async function failureOf(response: Response): Promise<LinkApiError> {
  if (response.status === 429) return new LinkApiError("rate-limited");
  // The shared session guard answers with text, not a code.
  if (response.status === 401) return new LinkApiError("signed-out");
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return new LinkApiError(typeof body?.error === "string" ? body.error : "unavailable");
}

const CALL_MS = 10_000;
/** These wait for the server to ask Base. */
const CHAIN_CALL_MS = 30_000;

const linkPath = (id: string, action = "") => `/api/links/${encodeURIComponent(id)}${action}`;

export function createLinkApi(getToken: GetToken, fetcher: typeof fetch = (...args) => fetch(...args)) {
  /** The deadline covers the session, the answer and its body. */
  async function call<T extends object>(
    path: string,
    { body, session = false, ms = CALL_MS }: { body?: object; session?: boolean; ms?: number } = {},
  ): Promise<T> {
    const aborter = new AbortController();
    try {
      return await within(ms, request<T>(path, { body, session, signal: aborter.signal }));
    } catch (error) {
      throw error instanceof LinkApiError ? error : new LinkApiError("network");
    } finally {
      aborter.abort();
    }
  }

  async function request<T>(path: string, { body, session, signal }: { body?: object; session: boolean; signal: AbortSignal }): Promise<T> {
    const token = session ? await getToken() : null;
    // A session that came too late must not send anything.
    signal.throwIfAborted();
    const response = await fetcher(path, {
      ...(body && { method: "POST", body: JSON.stringify(body) }),
      headers: {
        ...(body && { "Content-Type": "application/json" }),
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      signal,
    });
    if (!response.ok) throw await failureOf(response);
    const answer: unknown = await response.json().catch(() => null);
    if (typeof answer !== "object" || answer === null) throw new LinkApiError("unavailable");
    return answer as T;
  }

  return {
    async create({ id, fields }: LinkDraft, language: Language): Promise<void> {
      await call("/api/links", { session: true, body: { id, ...fields, units: fields.units.toString(), language } });
    },
    async list(): Promise<OwnLink[]> {
      const { links } = await call<{ links?: OwnLink[] }>("/api/links", { session: true });
      if (!Array.isArray(links)) throw new LinkApiError("unavailable");
      // One altered link must not hide the others.
      return links.filter((link) => intact(link.id, link));
    },
    /** `opening` only tells the server to count a visit. */
    async read(id: string, opening = false): Promise<PublicLink> {
      return checked(id, await call(linkPath(id, opening ? "?opening=1" : "")));
    },
    async attempt(id: string, wallet: Address): Promise<{ validBefore: number; fromBlock: bigint }> {
      const { validBefore, fromBlock } = await call<{ validBefore?: unknown; fromBlock?: unknown }>(linkPath(id, "/attempt"), {
        session: true,
        body: { wallet },
        ms: CHAIN_CALL_MS,
      });
      if (typeof validBefore !== "number" || typeof fromBlock !== "string" || !/^\d+$/.test(fromBlock)) throw new LinkApiError("unavailable");
      return { validBefore, fromBlock: BigInt(fromBlock) };
    },
    async verify(id: string, hash?: Hex): Promise<PublicLink> {
      return checked(id, await call(linkPath(id, "/verify"), { body: hash ? { hash } : {}, ms: CHAIN_CALL_MS }));
    },
    async cancel(id: string): Promise<PublicLink> {
      return checked(id, await call(linkPath(id, "/cancel"), { session: true, body: {}, ms: CHAIN_CALL_MS }));
    },
  };
}

export type LinkApi = ReturnType<typeof createLinkApi>;

/** The links opened since the page loaded. */
const opened = new Set<string>();

/** Marks the first read that works as the opening, so the page's later checks don't count. */
export function openingRead(read: LinkApi["read"]): (id: string) => Promise<PublicLink> {
  return async (id) => {
    const opening = !opened.has(id);
    opened.add(id);
    try {
      return await read(id, opening);
    } catch (error) {
      if (opening) opened.delete(id);
      throw error;
    }
  };
}
