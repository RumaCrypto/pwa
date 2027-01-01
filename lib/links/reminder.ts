import type { Address } from "viem";
import { sentFromHere, unresolvedSend } from "./check-link";
import { LinkApiError, type LinkApi } from "./client";
import { forgetLink, readPendingLink, topUpFor, type PendingLink, type TopUp } from "./pending-link";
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

interface TopUpInput {
  saved: PendingLink | null;
  /** Null until the link is read again. */
  reminder: Reminder | null;
  balance: bigint | null;
  /** The last balance read failed. */
  failed: boolean;
}

/** What to say while adding money. They have just come from the link, so a failed read doesn't hide it. */
export function visibleTopUp({ saved, reminder, balance, failed }: TopUpInput): ({ name: string } & TopUp) | null {
  if (!saved || !reminder || reminder === "gone" || (balance === null && !failed)) return null;
  // Its money may already be on the way.
  if (reminder !== "unknown" && reminder.kind === "confirming") return null;
  const topUp = topUpFor(saved, balance);
  return topUp && { name: saved.name, ...topUp };
}
