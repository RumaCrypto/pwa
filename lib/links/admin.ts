// The operator's commands. Plain Node runs this: relative imports with extension, no TypeScript-only syntax.
import { DeadlineError, within } from "./deadline.ts";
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
  /** A line per link while a recheck runs. */
  progress(line: string): void;
}

export interface AdminResult {
  text: string;
  /** False makes the script exit with an error. */
  ok: boolean;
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

A userId looks like did:privy:abc123.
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
  // Anything else would report success while the person stays as they were.
  if (needs === "user" && !/^did:privy:[A-Za-z0-9]+$/.test(target)) return null;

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
const REDIS_MS = 4_000;

/** Each command has its own end; one that ran out of time may still run later. */
function bounded(redis: AdminRedis): AdminRedis {
  const bound =
    <A extends unknown[], R>(command: (...args: A) => Promise<R>) =>
    (...args: A) =>
      within(REDIS_MS, command.apply(redis, args));
  return {
    hGetAll: bound(redis.hGetAll),
    hDel: bound(redis.hDel),
    exists: bound(redis.exists),
    set: bound(redis.set),
    del: bound(redis.del),
    rPush: bound(redis.rPush),
    zRange: bound(redis.zRange),
    zRem: bound(redis.zRem),
    zCard: bound(redis.zCard),
    scan: bound(redis.scan),
    eval: bound(redis.eval),
  };
}

const date = (ms: string | number | undefined) => {
  const at = new Date(Number(ms ?? NaN));
  return Number.isNaN(at.getTime()) ? "unreadable" : at.toISOString();
};
const yesNo = (value: boolean) => (value ? "yes" : "no");
const done = (text: string): AdminResult => ({ text, ok: true });
const refused = (text: string): AdminResult => ({ text, ok: false });
const notFound = (id: string) => refused(`Link ${id} not found. Nothing changed.`);

export async function runAdmin(args: string[], client: AdminRedis, deps: AdminDeps): Promise<AdminResult> {
  const command = parseAdmin(args);
  if (!command) return refused(HELP);
  const redis = bounded(client);
  const { name, target } = command;
  if (name === "show") return show(target, redis, deps.now());
  if (name === "recheck") return recheck(command.origin, redis, deps);

  if ((name === "block" || name === "unblock") && !(await redis.exists(linkKey(target)))) return notFound(target);
  // Before the change, so none goes unrecorded.
  const entry = { at: new Date(deps.now()).toISOString(), by: command.by, reason: command.reason, action: name, target };
  await redis.rPush(LINKS_AUDIT_KEY, JSON.stringify(entry));

  // A valid id may still be the wrong one: the change is made, with a warning.
  const links = CHANGES.get(name) === "user" ? await redis.zCard(linksKey(target)) : 0;
  const warning = links === 0 ? "\nWARNING: this person has no links. Check the id." : "";

  switch (name) {
    case "block": {
      const blocked = await redis.eval(BLOCK, { keys: [linkKey(target)], arguments: ["blocked", "1"] });
      if (!blocked) return refused(`Link ${target} not found: it disappeared. The audit entry was already written.`);
      return done(`Link ${target} blocked. This doesn't stop a signed transfer or return money.`);
    }
    case "unblock":
      // The store never writes the field on a link that isn't blocked.
      await redis.hDel(linkKey(target), "blocked");
      return done(`Link ${target} unblocked.`);
    case "block-user":
      await redis.set(linkBlockedKey(target), "1");
      return done(`Person ${target} blocked (${links} links). This doesn't stop a signed transfer or return money.${warning}`);
    case "unblock-user":
      await redis.del(linkBlockedKey(target));
      return done(`Person ${target} unblocked.${warning}`);
    case "delete-user": {
      const deleted = await deleteLinks(target, redis);
      return done(`Deleted ${deleted} links of ${target}. A block on them stays. Transfers on Base can't be deleted.${warning}`);
    }
    case "disable":
      await redis.set(LINKS_DISABLED_KEY, "1");
      return done("Request links are off. Checks of pending transfers keep working.");
    default:
      await redis.del(LINKS_DISABLED_KEY);
      return done("Request links are on, unless REQUEST_LINKS_DISABLED is set on the server.");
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

async function show(id: string, redis: AdminRedis, now: number): Promise<AdminResult> {
  const link = await redis.hGetAll(linkKey(id));
  if (!link.userId) return refused(`Link ${id} not found.`);
  const ownerBlocked = (await redis.exists(linkBlockedKey(link.userId))) === 1;
  const attempts = Object.entries(await redis.hGetAll(linkAttemptsKey(id)));
  const expired = link.status === "open" && now >= Number(link.expiresAt);

  const lines = [
    `link ${id}`,
    `  owner:          ${link.userId}`,
    `  recipient:      ${link.address ?? "unreadable"}`,
    `  status:         ${expired ? "expired" : link.status}`,
    `  amount:         ${/^\d+$/.test(link.units) ? `${(Number(link.units) / 1e6).toFixed(2)} USDC` : "unreadable"}`,
    `  created:        ${date(link.createdAt)}`,
    `  expires:        ${date(link.expiresAt)}`,
    ...(link.completedAt ? [`  completed:      ${date(link.completedAt)}`] : []),
    ...(link.txHash ? [`  tx:             ${link.txHash}`] : []),
    `  link blocked:   ${yesNo(link.blocked === "1")}`,
    `  owner blocked:  ${yesNo(ownerBlocked)}`,
    `  attempts:       ${attempts.length}`,
    ...attempts.map(([wallet, value]) => {
      // "fromBlock:validBefore:createdAt", the last two in seconds.
      const [, validBefore, createdAt] = value.split(":");
      return `    ${wallet}  started ${date(Number(createdAt) * 1_000)}  valid until ${date(Number(validBefore) * 1_000)}`;
    }),
  ];
  return done(lines.join("\n"));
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

type Outcome = "completed" | "not paid" | "still unknown";

/** What the server's answer says about the link; throws when it couldn't check. */
async function verify(url: string, fetcher: typeof fetch): Promise<Outcome | "blocked"> {
  const response = await fetcher(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
    redirect: "error",
    signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  // PublicLink: `pending` means an attempt is still undecided.
  const link = ((await response.json()) as { link?: { status?: unknown; pending?: unknown } }).link;
  if (link?.status === "completed" || link?.status === "blocked") return link.status;
  if (typeof link?.status !== "string" || typeof link.pending !== "boolean") throw new Error("unexpected answer");
  return link.pending ? "still unknown" : "not paid";
}

/** A blocked link's answer hides the result: read what the check saved. */
async function savedOutcome(id: string, redis: AdminRedis): Promise<Outcome> {
  if ((await redis.hGetAll(linkKey(id))).status === "completed") return "completed";
  return Object.keys(await redis.hGetAll(linkAttemptsKey(id))).length > 0 ? "still unknown" : "not paid";
}

/** A timeout's own message doesn't say what was slow, or is empty. */
function reasonOf(error: unknown): string {
  if (error instanceof DeadlineError) return `Redis didn't answer in ${REDIS_MS / 1_000} seconds`;
  const { name, message } = error as Error;
  return name === "TimeoutError" ? `the server didn't answer in ${VERIFY_TIMEOUT_MS / 1_000} seconds` : message || name;
}

async function recheck(origin: string, redis: AdminRedis, { fetcher, progress }: AdminDeps): Promise<AdminResult> {
  const count = { completed: 0, "not paid": 0, "still unknown": 0, failed: 0 };
  const ids = await idsWithAttempts(redis);
  for (const [index, id] of ids.entries()) {
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    let line: string;
    try {
      const answer = await verify(`${origin}/api/links/${id}/verify`, fetcher);
      const outcome = answer === "blocked" ? await savedOutcome(id, redis) : answer;
      count[outcome] += 1;
      line = answer === "blocked" ? `${outcome} (blocked)` : outcome;
    } catch (error) {
      count.failed += 1;
      line = `failed: ${reasonOf(error)}`;
    }
    progress(`${index + 1}/${ids.length} ${id}  ${line}`);
  }
  const summary = Object.entries(count).map(([outcome, n]) => `${n} ${outcome}`).join(", ");
  if (count["still unknown"] + count.failed === 0) return done(summary);
  return refused(`${summary}\nRun it again until none is unknown or failed.`);
}
