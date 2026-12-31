import type { LinkLimits } from "./limits";
import type { LinkStore } from "./store";

declare const safe: unique symbol;
/** Only `shortId` and `errorKind` make one, so nothing personal fits in a log. */
export type SafeText = string & { readonly [safe]: true };

export type LinkEvent =
  | "created" | "opened" | "attempt" | "completed" | "dropped" | "cancelled" | "expired_seen"
  | "limited" | "redis_error" | "chain_error" | "failed"
  | "tampered"
  // On the phone's own console.
  | "send_unknown";

/** A step that may fail: a store command, or one of ours. */
type LogStep = keyof LinkStore | "connect" | "limit" | "preview" | "head" | "hash" | "resolve";

export interface LogFields {
  link?: SafeText;
  op?: LogStep;
  limit?: keyof LinkLimits | "pending";
  error?: SafeText;
  /** How long the server took; in completed and dropped, only its check on Base. */
  ms?: number;
  /** From the attempt to its transfer. */
  seconds?: number;
}

export type LinkLog = (event: LinkEvent, fields?: LogFields) => void;

/** Whoever has a full id can open the link. */
export const shortId = (id: string) => id.slice(0, 6) as SafeText;

/** The error's class only: messages can carry addresses and RPC keys. */
export function errorKind(error: unknown): SafeText {
  const name = error instanceof Error ? error.name : "";
  return (/^[A-Za-z]{1,60}$/.test(name) ? name : "unknown") as SafeText;
}

const ALERTS = new Set<LinkEvent>(["tampered"]);

/** Never throws: a log must not change an answer. */
export const logLink: LinkLog = (event, fields = {}) => {
  try {
    const alert = ALERTS.has(event);
    const line = JSON.stringify({ tag: "links", event, ...(alert ? { alert } : {}), ...fields });
    if (alert || fields.error) console.error(line);
    else console.log(line);
  } catch {
    // Nowhere left to say it.
  }
};

export function stopwatch(): () => number {
  const start = performance.now();
  return () => Math.round(performance.now() - start);
}

/** A failure that is already in the log. */
export class LoggedError extends Error {
  override name = "LoggedError";
}

/**
 * Runs one step; if it fails, logs it once, however many steps it is inside of.
 * A step still running when an outer one runs out of time may log its own failure later.
 */
export async function watch<T>(
  log: LinkLog,
  event: "redis_error" | "chain_error",
  fields: { op: LogStep; link?: SafeText },
  run: () => Promise<T>,
): Promise<T> {
  const took = stopwatch();
  try {
    return await run();
  } catch (error) {
    if (error instanceof LoggedError) throw error;
    log(event, { ...fields, error: errorKind(error), ms: took() });
    throw new LoggedError();
  }
}

/** For any other failure. */
export function logFailure(log: LinkLog, error: unknown, link?: string | null): void {
  if (!(error instanceof LoggedError)) log("failed", { ...(link ? { link: shortId(link) } : {}), error: errorKind(error) });
}
