import { buildLimiter, type Limiter } from "../intents/guard";
import { isLinkId } from "./fingerprint";

export interface LinkLimits {
  /** Links open at once, and created per day, by one person. */
  open: number;
  daily: number;
  /** Reads per minute: of one link by one IP, and by one IP in total. */
  read: number;
  ip: number;
  /** Attempts per hour by one person. */
  attempt: number;
  /** Checks on Base per minute, in total. */
  verify: number;
}

type Env = Record<string, string | undefined>;

const DEFAULTS: LinkLimits = { open: 10, daily: 20, read: 30, ip: 600, attempt: 10, verify: 300 };
const MINUTE_MS = 60_000;

/** REQUEST_LINKS_LIMITS, e.g. "open=10,daily=20"; an invalid entry keeps its default. */
export function readLinkLimits(env: Env = process.env): LinkLimits {
  const limits = { ...DEFAULTS };
  for (const entry of (env.REQUEST_LINKS_LIMITS ?? "").split(",").map((part) => part.trim()).filter(Boolean)) {
    const [, key, value] = /^(\w+)=([1-9]\d{0,8})$/.exec(entry) ?? [];
    if (key && Object.hasOwn(DEFAULTS, key)) limits[key as keyof LinkLimits] = Number(value);
    else console.warn(`[links] Ignored in REQUEST_LINKS_LIMITS: ${entry}`);
  }
  return limits;
}

/** An off switch: any value but "false" or "0" counts. */
export function linksDisabled(env: Env = process.env): boolean {
  return !/^(false|0)?$/i.test(env.REQUEST_LINKS_DISABLED?.trim() ?? "");
}

export interface LinkLimiters {
  read(id: string, ip: string): Promise<boolean>;
  attempt(userId: string): Promise<boolean>;
  verify(): Promise<boolean>;
}

export async function createLinkLimiters(
  limits: LinkLimits,
  build: (rate: { limit: number; windowMs: number }, prefix: string) => Promise<Limiter> = buildLimiter,
  onLimited: (limit: keyof LinkLimits, id?: string) => void = () => {},
): Promise<LinkLimiters> {
  const [link, ip, attempt, verify] = await Promise.all([
    build({ limit: limits.read, windowMs: MINUTE_MS }, "ruma:links-limit:read"),
    build({ limit: limits.ip, windowMs: MINUTE_MS }, "ruma:links-limit:ip"),
    build({ limit: limits.attempt, windowMs: 60 * MINUTE_MS }, "ruma:links-limit:attempt"),
    build({ limit: limits.verify, windowMs: MINUTE_MS }, "ruma:links-limit:verify"),
  ]);
  const tell = (allowed: boolean, ...limited: Parameters<typeof onLimited>) => {
    if (!allowed) onLimited(...limited);
    return allowed;
  };
  return {
    // Phones share their carrier's IP, so the tight limit is per link and IP together.
    read: async (id, from) =>
      tell(await ip(from), "ip") && (!isLinkId(id) || tell(await link(`${id}:${from}`), "read", id)),
    attempt: async (userId) => tell(await attempt(userId), "attempt"),
    verify: async () => tell(await verify("all"), "verify"),
  };
}
