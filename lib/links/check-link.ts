import type { Address, Hex } from "viem";
import type { LinkChain } from "./chain";
import { LinkApiError, type LinkApi } from "./client";
import { clearPendingSend, pendingSendOnDevice, readPendingSend, type DeviceStorage, type PendingSend } from "./pending-send";
import type { PublicLink } from "./rules";
import type { Unresolved } from "./screen-state";
import { isSending, settlePendingSend } from "./send-link";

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

/** A send for this link whose result isn't known, without asking anyone. */
export function unresolvedSend(id: string, wallet: Address | null, storage: DeviceStorage | null): Unresolved | null {
  return savedSend(id, wallet, storage) ?? (wallet && isSending(wallet, id) ? "running" : null);
}

/** Asks Base about a saved send first; the link only matters when there is none. Never throws. */
export async function checkLink(id: string, wallet: Address | null, deps: CheckDeps, { verify }: { verify: boolean }): Promise<LinkCheck> {
  const send = unresolvedSend(id, wallet, deps.storage);
  if (send === "running") return { kind: "confirming", send: null };
  if (!send) return readLink(id, deps, verify, false);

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

/** Forgets a send whose result is known. */
export function forget(send: PendingSend, storage: DeviceStorage | null): void {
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
