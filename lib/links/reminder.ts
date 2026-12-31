import type { Address } from "viem";
import { sentFromHere, unresolvedSend } from "./check-link";
import { LinkApiError, type LinkApi } from "./client";
import { forgetLink, readPendingLink, type PendingLink } from "./pending-link";
import type { DeviceStorage } from "./pending-send";

/**
 * "gone": there is nothing to remind of. "unknown": the link couldn't be read.
 * "confirming": a send was made and its result isn't known.
 */
export type Reminder = { kind: "pending" | "confirming"; pending: PendingLink; address: Address } | "gone" | "unknown";

interface ReminderDeps {
  api: Pick<LinkApi, "read">;
  storage: DeviceStorage | null;
  now(): number;
}

/** These won't change by asking again. */
const FINAL = ["not-found", "blocked", "tampered"];

/** Reads the saved link again, and forgets it when it no longer takes a send. Never throws. */
export async function checkReminder(wallet: Address, { api, storage, now }: ReminderDeps): Promise<Reminder> {
  const pending = readPendingLink(storage, now());
  if (!pending) return "gone";
  const { id } = pending;
  const forget = () => {
    forgetLink(storage, id);
    return "gone" as const;
  };
  const isPaid = () => typeof sentFromHere(id, wallet, storage) === "number";
  if (isPaid()) return forget();

  const link = await api.read(id).catch((error: unknown) => (error instanceof LinkApiError ? error.code : "unavailable"));
  if (typeof link === "string") return FINAL.includes(link) ? forget() : "unknown";
  if (isPaid() || link.status !== "open" || link.address.toLowerCase() === wallet.toLowerCase()) return forget();
  // Closed by the person, or replaced, while reading.
  if (readPendingLink(storage, now())?.id !== id) return "gone";
  return { kind: unresolvedSend(id, wallet, storage) ? "confirming" : "pending", pending, address: link.address };
}
