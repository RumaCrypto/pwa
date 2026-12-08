import type { RedisClientType } from "redis";

/** REDIS_URL, e.g. rediss://default:<password>@<host>:<port>; null when unset. */
export function redisUrl(env: Record<string, string | undefined> = process.env): string | null {
  return env.REDIS_URL?.trim() || null;
}

let shared: Promise<RedisClientType> | undefined;

/** One connection per server instance, opened on first use; a failed connect is retried on the next call. */
export function getRedis(url: string): Promise<RedisClientType> {
  shared ??= (async () => {
    const { createClient } = await import("redis");
    const client = createClient({ url }) as RedisClientType;
    // Without a listener a dropped connection would crash the process; the client reconnects on its own.
    client.on("error", (error: unknown) => console.error("[redis]", error instanceof Error ? error.message : "unknown"));
    await client.connect();
    return client;
  })().catch((error: unknown) => {
    shared = undefined;
    throw error;
  });
  return shared;
}

/** Fixed window per key, counted in Redis so it holds across instances. */
export function createRedisLimiter(redis: () => Promise<Pick<RedisClientType, "multi">>, limit: number, windowMs: number, prefix: string, now: () => number = Date.now) {
  return async (key: string): Promise<boolean> => {
    const id = `${prefix}:${key}:${Math.floor(now() / windowMs)}`;
    const [count] = await (await redis()).multi().incr(id).pExpire(id, windowMs * 2).exec();
    return Number(count) <= limit;
  };
}
