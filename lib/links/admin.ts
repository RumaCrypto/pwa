// The operator's commands. Plain Node runs this: relative imports with extension, no TypeScript-only syntax.
import { isLinkId } from "./fingerprint.ts";
import {
  LINKS_AUDIT_KEY,
  LINKS_DISABLED_KEY,
  linkAttemptsKey,
  linkBlockedKey,
  linkKey,
  linkVerifyKey,
  linksKey,
} from "./keys.ts";

/** The part of a node-redis client the commands use. */
export interface AdminRedis {
  hGetAll(key: string): Promise<Record<string, string>>;
  hDel(key: string, field: string): Promise<unknown>;
  exists(key: string): Promise<number>;
  set(key: string, value: string): Promise<unknown>;
  del(key: string): Promise<number>;
  rPush(key: string, value: string): Promise<unknown>;
  zRange(key: string, start: number, stop: number): Promise<string[]>;
  zRem(key: string, members: string[]): Promise<unknown>;
  zCard(key: string): Promise<number>;
  scan(cursor: string, options: { MATCH: string; COUNT: number }): Promise<{ cursor: string; keys: string[] }>;
  eval(script: string, options: { keys: string[]; arguments: string[] }): Promise<unknown>;
}

export interface AdminDeps {
  now(): number;
  fetcher: typeof fetch;
}

export const HELP = `Usage: REDIS_URL=... node scripts/links-admin.mjs <command>

  show <id>                     a link and its attempts (read only)
  block <id>                    hide a link and refuse new attempts
  unblock <id>
  block-user <userId>           no new links, and all of theirs are blocked
  unblock-user <userId>
  delete-user <userId> --yes    delete a person's links (their block stays)
  disable | enable              switch request links off or on
  recheck --url <origin>        verify every link with attempts

Every command that changes something needs --by <who> --reason <why>.`;

const CHANGES = new Map([
  ["block", "id"],
  ["unblock", "id"],
  ["block-user", "user"],
  ["unblock-user", "user"],
  ["delete-user", "user"],
  ["disable", null],
  ["enable", null],
]);

export interface AdminCommand {
  name: string;
  /** A link id, a userId or "all". */
  target: string;
  by: string;
  reason: string;
  origin: string;
}

/** An https origin, or http on localhost; null otherwise. */
function originOf(raw: string): string | null {
  const url = URL.parse(raw);
  if (!url || url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  return url.protocol === "https:" || (url.protocol === "http:" && local) ? url.origin : null;
}

/** The command in these arguments; null if anything is missing, unknown or repeated. */
export function parseAdmin(args: string[]): AdminCommand | null {
  const [name, ...rest] = args;
  const kind = CHANGES.get(name);
  const allowed = CHANGES.has(name) ? ["--by", "--reason"] : name === "recheck" ? ["--url"] : [];
  if (name === "delete-user") allowed.push("--yes");

  const flags = new Map<string, string>();
  const positional: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (!arg.startsWith("-")) {
      positional.push(arg);
      continue;
    }
    if (!allowed.includes(arg) || flags.has(arg)) return null;
    const value = arg === "--yes" ? "yes" : rest[++i]?.trim();
    if (!value || value.startsWith("--")) return null;
    flags.set(arg, value);
  }
  if (flags.size !== allowed.length) return null;

  const needs = name === "show" ? "id" : kind;
  if (needs === undefined && name !== "recheck") return null;
  if (positional.length !== (needs ? 1 : 0)) return null;
  const target = positional[0] ?? "all";
  if (needs === "id" && !isLinkId(target)) return null;
  if (needs === "user" && /\s/.test(target)) return null;

  const origin = name === "recheck" ? originOf(flags.get("--url")!) : "";
  if (origin === null) return null;
  return { name, target, by: flags.get("--by") ?? "", reason: flags.get("--reason") ?? "", origin };
}

// Sets the field only on a link that exists: a new hash would never expire.
const BLOCK = `
if redis.call('EXISTS', KEYS[1]) == 0 then return 0 end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
return 1
`;

const PAGE = 100;
/** Between checks: stays well under the total cap. */
const PAUSE_MS = 500;
const VERIFY_TIMEOUT_MS = 70_000;

const date = (ms: string | number | undefined) => {
  const at = new Date(Number(ms ?? NaN));
  return Number.isNaN(at.getTime()) ? "unreadable" : at.toISOString();
};
const yesNo = (value: boolean) => (value ? "yes" : "no");
const notFound = (id: string) => `Link ${id} not found. Nothing changed.`;

export async function runAdmin(args: string[], redis: AdminRedis, deps: AdminDeps): Promise<string> {
  const command = parseAdmin(args);
  if (!command) return HELP;
  const { name, target } = command;
  if (name === "show") return show(target, redis, deps.now());
  if (name === "recheck") return recheck(command.origin, redis, deps.fetcher);

  if ((name === "block" || name === "unblock") && !(await redis.exists(linkKey(target)))) return notFound(target);
  // Before the change, so none goes unrecorded.
  const entry = { at: new Date(deps.now()).toISOString(), by: command.by, reason: command.reason, action: name, target };
  await redis.rPush(LINKS_AUDIT_KEY, JSON.stringify(entry));

  switch (name) {
    case "block": {
      const done = await redis.eval(BLOCK, { keys: [linkKey(target)], arguments: ["blocked", "1"] });
      if (!done) return notFound(target);
      return `Link ${target} blocked. This doesn't stop a signed transfer or return money.`;
    }
    case "unblock":
      // The store never writes the field on a link that isn't blocked.
      await redis.hDel(linkKey(target), "blocked");
      return `Link ${target} unblocked.`;
    case "block-user":
      await redis.set(linkBlockedKey(target), "1");
      return `Person ${target} blocked (${await redis.zCard(linksKey(target))} links). This doesn't stop a signed transfer or return money.`;
    case "unblock-user":
      await redis.del(linkBlockedKey(target));
      return `Person ${target} unblocked.`;
    case "delete-user":
      return `Deleted ${await deleteLinks(target, redis)} links of ${target}. A block on them stays. Transfers on Base can't be deleted.`;
    case "disable":
      await redis.set(LINKS_DISABLED_KEY, "1");
      return "Request links are off. Checks of pending transfers keep working.";
    default:
      await redis.del(LINKS_DISABLED_KEY);
      return "Request links are on, unless REQUEST_LINKS_DISABLED is set on the server.";
  }
}

/** A page at a time; the list goes away with its last id. */
async function deleteLinks(userId: string, redis: AdminRedis): Promise<number> {
  const list = linksKey(userId);
  let deleted = 0;
  for (;;) {
    const ids = await redis.zRange(list, 0, PAGE - 1);
    if (ids.length === 0) return deleted;
    for (const id of ids) {
      deleted += await redis.del(linkKey(id));
      await redis.del(linkAttemptsKey(id));
      await redis.del(linkVerifyKey(id));
    }
    await redis.zRem(list, ids);
  }
}

async function show(id: string, redis: AdminRedis, now: number): Promise<string> {
  const link = await redis.hGetAll(linkKey(id));
  if (!link.userId) return `Link ${id} not found.`;
  const ownerBlocked = (await redis.exists(linkBlockedKey(link.userId))) === 1;
  const attempts = Object.entries(await redis.hGetAll(linkAttemptsKey(id)));
  const expired = link.status === "open" && now >= Number(link.expiresAt);

  return [
    `link ${id}`,
    `  owner:          ${link.userId}`,
    `  status:         ${expired ? "expired" : link.status}`,
    `  amount:         ${/^\d+$/.test(link.units) ? `${(Number(link.units) / 1e6).toFixed(2)} USDC` : "unreadable"}`,
    `  created:        ${date(link.createdAt)}`,
    `  expires:        ${date(link.expiresAt)}`,
    ...(link.completedAt ? [`  completed:      ${date(link.completedAt)}`] : []),
    `  link blocked:   ${yesNo(link.blocked === "1")}`,
    `  owner blocked:  ${yesNo(ownerBlocked)}`,
    `  attempts:       ${attempts.length}`,
    ...attempts.map(([wallet, value]) => {
      // "fromBlock:validBefore:createdAt", the last two in seconds.
      const [, validBefore, createdAt] = value.split(":");
      return `    ${wallet}  started ${date(Number(createdAt) * 1_000)}  valid until ${date(Number(validBefore) * 1_000)}`;
    }),
  ].join("\n");
}

async function idsWithAttempts(redis: AdminRedis): Promise<string[]> {
  const [prefix, suffix] = linkAttemptsKey("*").split("*");
  const ids = new Set<string>(); // SCAN may repeat a key.
  let cursor = "0";
  do {
    const page = await redis.scan(cursor, { MATCH: linkAttemptsKey("*"), COUNT: PAGE });
    for (const key of page.keys) ids.add(key.slice(prefix.length, -suffix.length));
    cursor = page.cursor;
  } while (cursor !== "0");
  return [...ids].filter(isLinkId);
}

/** The link's status after the server checks it; throws when it couldn't. */
async function verify(url: string, fetcher: typeof fetch): Promise<string> {
  const response = await fetcher(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
    redirect: "error",
    signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const status = ((await response.json()) as { link?: { status?: unknown } }).link?.status;
  if (typeof status !== "string") throw new Error("unexpected answer");
  return status;
}

async function recheck(origin: string, redis: AdminRedis, fetcher: typeof fetch): Promise<string> {
  const lines: string[] = [];
  let completed = 0;
  let pending = 0;
  let failed = 0;
  for (const [index, id] of (await idsWithAttempts(redis)).entries()) {
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    try {
      const status = await verify(`${origin}/api/links/${id}/verify`, fetcher);
      if (status === "completed") completed += 1;
      else pending += 1;
      lines.push(`${id}  ${status}`);
    } catch (error) {
      failed += 1;
      lines.push(`${id}  failed: ${(error as Error).message}`);
    }
  }
  return [...lines, `${completed} completed, ${pending} pending, ${failed} failed`].join("\n");
}
