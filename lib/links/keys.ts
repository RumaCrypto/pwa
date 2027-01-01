// Shared with scripts/links-admin.mjs, which plain Node runs: no imports, no TypeScript-only syntax.

/** Hash with the link's data. The admin script sets its `blocked` field to "1". */
export const linkKey = (id: string) => `ruma:link:${id}`;
/** Hash: wallet to "fromBlock:validBefore:createdAt". */
export const linkAttemptsKey = (id: string) => `ruma:link:${id}:attempts`;
/** Sorted set: link ids by creation time in ms. */
export const linksKey = (userId: string) => `ruma:links:${userId}`;
/** Exists while the person is blocked. */
export const linkBlockedKey = (userId: string) => `ruma:link-blocked:${userId}`;
export const linkVerifyKey = (id: string) => `ruma:link-verify:${id}`;
/** Exists while request links are off. */
export const LINKS_DISABLED_KEY = "ruma:links-disabled";
export const LINKS_AUDIT_KEY = "ruma:links-audit";

export const DAY_MS = 86_400_000;
export const LINK_TTL_MS = 7 * DAY_MS;
/** Counted from expiry. */
export const DELETE_AFTER_MS = 90 * DAY_MS;
export const ATTEMPT_TTL_SECONDS = 300;
export const MAX_ATTEMPTS = 20;
export const MAX_LISTED = 50;
export const VERIFY_CLAIM_MS = 5_000;
