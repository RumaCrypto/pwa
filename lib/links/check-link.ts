import type { Address, Hex } from "viem";
import type { LinkChain } from "./chain";
import { LinkApiError, type LinkApi } from "./client";
import { linkNonce } from "./fingerprint";
import { clearPendingSend, pendingSendOnDevice, readPendingSend, readSent, type DeviceStorage, type PendingSend } from "./pending-send";
import type { PublicLink } from "./rules";
import type { Sent, Unresolved } from "./screen-state";
import { forgetTabSend, isSending, settlePendingSend, tabSend } from "./send-link";

export interface CheckDeps {
  api: Pick<LinkApi, "read" | "verify">;
  chain: LinkChain;
  /** Null when the browser blocks it: then nothing could be sent either. */
  storage: DeviceStorage | null;
}

export type LinkCheck =
  | { kind: "confirming"; send: PendingSend | null }
  | { kind: "paid"; send: PendingSend; txHash: Hex; paidAt: number }
  /** `notSent`: a saved send was just found to have moved nothing. */
  | { kind: "read"; link: PublicLink; notSent: boolean }
  | { kind: "failed"; code: string; notSent: boolean };

function savedSend(id: string, wallet: Address | null, storage: DeviceStorage | null): PendingSend | null {
  if (!storage) return null;
  try {
    // Signed out, any send from this device counts: its money may be moving.
    return wallet ? readPendingSend(storage, wallet, id) : pendingSendOnDevice(storage, id);
  } catch {
    return null;
  }
}

/** What this tab remembers of its own send, while its result isn't known. */
function unresolvedInTab(id: string, wallet: Address): Unresolved | null {
  const known = tabSend(wallet, id);
  if (known?.send && !known.result) return known.send;
  return isSending(wallet, id) ? "running" : null;
}

/** A send for this link whose result isn't known, without asking anyone. */
export function unresolvedSend(id: string, wallet: Address | null, storage: DeviceStorage | null): Unresolved | null {
  return savedSend(id, wallet, storage) ?? (wallet && unresolvedInTab(id, wallet));
}

/** Whether this device already completed the link. */
export function sentFromHere(id: string, wallet: Address | null, storage: DeviceStorage | null): Sent {
  const result = wallet && tabSend(wallet, id)?.result;
  if (result && result !== "unsent") return result.paidAt;
  try {
    return storage ? readSent(storage, wallet, id) : "unknown";
  } catch {
    return "unknown";
  }
}

/** Whether this wallet's one transfer for the link was used, from any device. Throws when Base can't say. */
export async function usedBy(wallet: Address, id: string, chain: LinkChain): Promise<boolean> {
  const { number } = await chain.head();
  return chain.authorizationUsed(wallet, linkNonce(id), number);
}

interface CheckOptions {
  verify: boolean;
  /** The send the screen was confirming: it counts even if its saved copy is gone. */
  known?: Unresolved | null;
}

/** Asks Base about an unresolved send first; the link only matters when there is none. Never throws. */
export async function checkLink(id: string, wallet: Address | null, deps: CheckDeps, { verify, known = null }: CheckOptions): Promise<LinkCheck> {
  const held = unresolvedSend(id, wallet, deps.storage);
  if (held === "running") return { kind: "confirming", send: null };
  const send = held ?? known;
  if (!send) return readLink(id, deps, verify, false);

  if (!held && wallet) {
    const ended = endedInTab(id, wallet, send);
    if (ended === "unsent") return readLink(id, deps, verify, true);
    if (ended) return ended;
  }
  if (send === "running") return wallet ? findLost(id, wallet, deps) : { kind: "confirming", send: null };

  // Failing to ask is "we don't know".
  const outcome = await settlePendingSend(send, deps.chain).catch(() => ({ kind: "pending" }) as const);
  if (outcome.kind === "paid") return { ...outcome, send };
  if (outcome.kind === "pending") return { kind: "confirming", send };

  // Another tab may have sent again meanwhile.
  const current = savedSend(id, wallet, deps.storage);
  if (current && current.validBefore !== send.validBefore) return { kind: "confirming", send: current };
  forget(send, deps.storage);
  return readLink(id, deps, verify, true);
}

/** How this tab's send ended, if it is the one being confirmed. */
function endedInTab(id: string, wallet: Address, confirming: Unresolved): Extract<LinkCheck, { kind: "paid" }> | "unsent" | null {
  const { send, result } = tabSend(wallet, id) ?? {};
  if (!result || (confirming !== "running" && confirming.validBefore !== send?.validBefore)) return null;
  if (result === "unsent") return result;
  return send ? { ...result, send } : null;
}

/** A send that left no data: only the wallet and the link say which transfer to look for. */
async function findLost(id: string, wallet: Address, deps: CheckDeps): Promise<LinkCheck> {
  const confirming = { kind: "confirming", send: null } as const;
  try {
    if (!(await usedBy(wallet, id, deps.chain))) return readLink(id, deps, true, true);
    const read = await readLink(id, deps, true, false);
    if (read.kind !== "read") return confirming;
    const { link } = read;
    if (link.status !== "open") return link.status === "completed" ? read : confirming;

    const send: PendingSend = { id, wallet, address: link.address, units: link.units, name: link.name, fromBlock: (await deps.chain.head()).number.toString(), validBefore: 0 };
    const outcome = await settlePendingSend(send, deps.chain);
    if (outcome.kind === "paid") return { ...outcome, send };
    return outcome.kind === "dead" ? { ...read, notSent: true } : confirming;
  } catch {
    return confirming;
  }
}

/** Forgets a send whose result is known. */
export function forget(send: PendingSend, storage: DeviceStorage | null): void {
  forgetTabSend(send.wallet, send.id);
  try {
    if (storage) clearPendingSend(storage, send.wallet, send.id);
  } catch {
    // It stays, and settles the same way next time.
  }
}

async function readLink(id: string, { api }: CheckDeps, verify: boolean, notSent: boolean): Promise<LinkCheck> {
  try {
    const link = await api.read(id);
    if (!verify || !("pending" in link) || !link.pending) return { kind: "read", link, notSent };
    // The server only learns of a transfer when someone asks it to check.
    const verified = await api.verify(id).catch((error: unknown) => {
      if (error instanceof LinkApiError && error.code === "tampered") throw error;
      return link;
    });
    return { kind: "read", link: verified, notSent };
  } catch (error) {
    return { kind: "failed", code: error instanceof LinkApiError ? error.code : "unavailable", notSent };
  }
}
