/** Bump when either document changes, so users accept the new text. */
export const LEGAL_VERSION = "2026-12-10";

export const LEGAL_ACCEPTANCE_KEY = "ruma-legal-acceptance";

export interface LegalAcceptance {
  version: string;
  /** ISO timestamp. */
  acceptedAt: string;
}

export function acceptanceRecord(now: Date = new Date()): LegalAcceptance {
  return { version: LEGAL_VERSION, acceptedAt: now.toISOString() };
}

/** Reads a stored record; anything malformed counts as not accepted. */
export function readAcceptance(raw: string | null): LegalAcceptance | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    if (typeof value?.version !== "string" || typeof value?.acceptedAt !== "string") return null;
    return { version: value.version, acceptedAt: value.acceptedAt };
  } catch {
    return null;
  }
}

export function acceptedCurrent(record: LegalAcceptance | null): boolean {
  return record?.version === LEGAL_VERSION;
}
