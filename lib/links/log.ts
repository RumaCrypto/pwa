declare const safe: unique symbol;
/** Only `shortId` and `errorKind` make one, so nothing personal fits in a log. */
export type SafeText = string & { readonly [safe]: true };

export interface LogFields {
  link?: SafeText;
  error?: SafeText;
}

/** Whoever has a full id can open the link. */
export const shortId = (id: string) => id.slice(0, 6) as SafeText;

/** The error's class only: messages can carry addresses and RPC keys. */
export function errorKind(error: unknown): SafeText {
  const name = error instanceof Error ? error.name : "";
  return (/^[A-Za-z]{1,60}$/.test(name) ? name : "unknown") as SafeText;
}

const ALERTS = new Set(["tampered"]);

export function logLink(event: string, fields: LogFields = {}): void {
  const alert = ALERTS.has(event);
  const line = JSON.stringify({ tag: "links", event, ...(alert ? { alert } : {}), ...fields });
  if (alert || fields.error) console.error(line);
  else console.log(line);
}
