import type { RedisClientType } from "redis";
import type { Address, Hex } from "viem";
import type { Language } from "../i18n/languages";
import {
  ATTEMPT_TTL_SECONDS,
  DAY_MS,
  DELETE_AFTER_MS,
  LINKS_DISABLED_KEY,
  LINK_TTL_MS,
  MAX_ATTEMPTS,
  MAX_LISTED,
  VERIFY_CLAIM_MS,
  linkAttemptsKey,
  linkBlockedKey,
  linkKey,
  linkVerifyKey,
  linksKey,
} from "./keys";
import type { LinkRecord, LinkStatus } from "./rules";
import type { AttemptRefusal, CancelResult, CreateResult, LinkAttempt, LinkSnapshot, LinkStore } from "./store";

// Inside a script Redis gives numbers as strings, and a missing hash field as false.
// `int` writes a number in full, never as 1.8e+12.
const CLOCK = `
local time = redis.call('TIME')
local seconds = tonumber(time[1])
local now = seconds * 1000 + math.floor(tonumber(time[2]) / 1000)
local function int(n) return string.format('%.0f', n) end
local function isBlocked(userId) return redis.call('EXISTS', '${linkBlockedKey("")}' .. userId) == 1 end
`;

// KEYS: link, owner's list. ARGV: id, userId, address, units, name, salt, language, open limit, daily limit, note (may be empty).
const CREATE = `${CLOCK}
local owner = redis.call('HGET', KEYS[1], 'userId')
if owner then
  if owner == ARGV[2] then return 'exists' end
  return 'taken'
end
if isBlocked(ARGV[2]) then return 'blocked' end

local open = 0
for _, id in ipairs(redis.call('ZRANGEBYSCORE', KEYS[2], '(' .. int(now - ${LINK_TTL_MS}), '+inf')) do
  local link = redis.call('HMGET', '${linkKey("")}' .. id, 'status', 'expiresAt')
  if link[1] == 'open' and now < tonumber(link[2]) then open = open + 1 end
end
if open >= tonumber(ARGV[8]) then return 'open-limit' end
if redis.call('ZCOUNT', KEYS[2], '(' .. int(now - ${DAY_MS}), '+inf') >= tonumber(ARGV[9]) then return 'daily-limit' end

local expiresAt = now + ${LINK_TTL_MS}
redis.call('HSET', KEYS[1],
  'id', ARGV[1], 'userId', ARGV[2], 'address', ARGV[3], 'units', ARGV[4], 'name', ARGV[5], 'salt', ARGV[6],
  'language', ARGV[7], 'createdAt', int(now), 'expiresAt', int(expiresAt), 'status', 'open')
if ARGV[10] ~= '' then redis.call('HSET', KEYS[1], 'note', ARGV[10]) end
redis.call('ZADD', KEYS[2], int(now), ARGV[1])
redis.call('PEXPIREAT', KEYS[1], int(expiresAt + ${DELETE_AFTER_MS}))
redis.call('PEXPIREAT', KEYS[2], int(expiresAt + ${DELETE_AFTER_MS}))
return 'created'
`;

/** A link as { id, fields, owner blocked (0 or 1), attempts, now }; false when missing. */
const SNAPSHOT = `${CLOCK}
local function snapshot(id)
  local key = '${linkKey("")}' .. id
  local userId = redis.call('HGET', key, 'userId')
  if not userId then return false end
  local blocked = 0
  if isBlocked(userId) then blocked = 1 end
  return { id, redis.call('HGETALL', key), blocked, redis.call('HGETALL', '${linkAttemptsKey("' .. id .. '")}'), now }
end
`;

// ARGV: id.
const GET = `${SNAPSHOT}
return snapshot(ARGV[1])
`;

// KEYS: owner's list. Ids past their deletion date go first; any other missing one, when found.
const LIST = `${SNAPSHOT}
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', int(now - ${LINK_TTL_MS + DELETE_AFTER_MS}))
local found = {}
for _, id in ipairs(redis.call('ZREVRANGE', KEYS[1], 0, -1)) do
  local link = snapshot(id)
  if link then found[#found + 1] = link else redis.call('ZREM', KEYS[1], id) end
  if #found == ${MAX_LISTED} then break end
end
return found
`;

// KEYS: link, attempts. ARGV: wallet, fromBlock.
const ADD_ATTEMPT = `${CLOCK}
local link = redis.call('HMGET', KEYS[1], 'userId', 'status', 'expiresAt', 'blocked')
if not link[1] then return { 'missing' } end
if link[4] == '1' or isBlocked(link[1]) then return { 'blocked' } end
if link[2] ~= 'open' or now >= tonumber(link[3]) then return { 'closed' } end

local old = redis.call('HGET', KEYS[2], ARGV[1])
if not old and redis.call('HLEN', KEYS[2]) >= ${MAX_ATTEMPTS} then return { 'full' } end
local fromBlock = ARGV[2]
if old then
  local oldBlock = string.match(old, '^(%d+):')
  if tonumber(oldBlock) < tonumber(fromBlock) then fromBlock = oldBlock end
end
local value = fromBlock .. ':' .. int(seconds + ${ATTEMPT_TTL_SECONDS}) .. ':' .. int(seconds)
redis.call('HSET', KEYS[2], ARGV[1], value)
redis.call('PEXPIREAT', KEYS[2], int(tonumber(link[3]) + ${DELETE_AFTER_MS}))
return { 'ok', value }
`;

// KEYS: attempts. ARGV: wallet, validBefore.
const DROP_ATTEMPT = `
local old = redis.call('HGET', KEYS[1], ARGV[1])
if old and string.match(old, '^%d+:(%d+):') == ARGV[2] then return redis.call('HDEL', KEYS[1], ARGV[1]) end
return 0
`;

// KEYS: link. ARGV: userId.
const CANCEL = `${CLOCK}
local link = redis.call('HMGET', KEYS[1], 'userId', 'status', 'expiresAt')
if not link[1] then return 'missing' end
if link[1] ~= ARGV[1] then return 'not-owner' end
if link[2] ~= 'open' then return link[2] end
if now >= tonumber(link[3]) then return 'expired' end
redis.call('HSET', KEYS[1], 'status', 'cancelled')
return 'cancelled'
`;

// KEYS: link. ARGV: txHash, completedAt.
const COMPLETE = `
local link = redis.call('HMGET', KEYS[1], 'userId', 'status')
if not link[1] or link[2] == 'completed' then return 0 end
redis.call('HSET', KEYS[1], 'status', 'completed', 'txHash', ARGV[1], 'completedAt', ARGV[2])
return 1
`;

type Snapshot = [id: string, fields: string[], ownerBlocked: number, attempts: string[], now: number];

/** A flat [field, value, …] reply as pairs. */
const pairs = (flat: string[]) => Array.from({ length: flat.length / 2 }, (_, i) => [flat[2 * i], flat[2 * i + 1]] as const);

function toAttempt(wallet: string, value: string): LinkAttempt {
  const [fromBlock, validBefore, createdAt] = value.split(":");
  return { wallet: wallet as Address, fromBlock: BigInt(fromBlock), validBefore: Number(validBefore), createdAt: Number(createdAt) };
}

const isNumber = (value: string | undefined) => /^\d+$/.test(value ?? "");
const STATUSES: readonly string[] = ["open", "completed", "cancelled"] satisfies LinkStatus[];

function toSnapshot([id, fields, ownerBlocked, attempts, now]: Snapshot): LinkSnapshot {
  const f: Record<string, string> = Object.fromEntries(pairs(fields));
  const completed = f.status === "completed";
  const tried = pairs(attempts);
  const readable =
    [f.units, f.createdAt, f.expiresAt, ...(completed ? [f.completedAt] : [])].every(isNumber) &&
    STATUSES.includes(f.status) &&
    tried.every(([, value]) => /^\d+:\d+:\d+$/.test(value));

  const record: LinkRecord = {
    id,
    userId: f.userId,
    address: f.address as Address,
    units: readable ? BigInt(f.units) : 0n,
    name: f.name,
    ...(f.note && { note: f.note }),
    salt: f.salt as Hex,
    language: f.language as Language,
    createdAt: Number(f.createdAt),
    expiresAt: Number(f.expiresAt),
    status: f.status as LinkStatus,
    blocked: f.blocked === "1",
    ...(completed ? { txHash: f.txHash as Hex, completedAt: Number(f.completedAt) } : {}),
  };
  return {
    record,
    ...(readable ? {} : { unreadable: true }),
    ownerBlocked: ownerBlocked === 1,
    attempts: readable ? tried.map(([wallet, value]) => toAttempt(wallet, value)) : [],
    now,
  };
}

export function createRedisLinkStore(redis: Pick<RedisClientType, "eval" | "set" | "exists">): LinkStore {
  const run = async <T>(script: string, keys: string[], args: string[] = []) =>
    (await redis.eval(script, { keys, arguments: args })) as unknown as T;

  return {
    create: ({ id, userId, address, units, name, note, salt, language }, limits) =>
      run<CreateResult>(
        CREATE,
        [linkKey(id), linksKey(userId)],
        [id, userId, address, units.toString(), name, salt, language, String(limits.open), String(limits.daily), note ?? ""],
      ),
    async get(id) {
      const found = await run<Snapshot | null>(GET, [], [id]);
      return found && toSnapshot(found);
    },
    async list(userId) {
      return (await run<Snapshot[]>(LIST, [linksKey(userId)])).map(toSnapshot);
    },
    async addAttempt(id, { wallet, fromBlock }) {
      const [result, value] = await run<["ok", string] | [AttemptRefusal, undefined?]>(
        ADD_ATTEMPT,
        [linkKey(id), linkAttemptsKey(id)],
        [wallet, fromBlock.toString()],
      );
      return result === "ok" ? { ok: true, attempt: toAttempt(wallet, value!) } : { ok: false, reason: result };
    },
    async dropAttempt(id, { wallet, validBefore }) {
      return (await run<number>(DROP_ATTEMPT, [linkAttemptsKey(id)], [wallet, String(validBefore)])) === 1;
    },
    cancel: (id, userId) => run<CancelResult>(CANCEL, [linkKey(id)], [userId]),
    async complete(id, { txHash, paidAt }) {
      return (await run<number>(COMPLETE, [linkKey(id)], [txHash, String(paidAt * 1_000)])) === 1;
    },
    async claimVerify(id) {
      return (await redis.set(linkVerifyKey(id), "1", { NX: true, PX: VERIFY_CLAIM_MS })) === "OK";
    },
    async disabled() {
      return (await redis.exists(LINKS_DISABLED_KEY)) === 1;
    },
  };
}
