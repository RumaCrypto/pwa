import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getAddress, type Address, type Hex } from "viem";
import { createClient } from "redis";
import { newSalt } from "./fingerprint";
import { DELETE_AFTER_MS, LINKS_DISABLED_KEY, LINK_TTL_MS, linkAttemptsKey, linkBlockedKey, linkKey, linksKey } from "./keys";
import { getLinkStore, type LinkAttempt, type LinkStore, type NewLink } from "./store";
import { createMemoryLinkStore } from "./store-memory";
import { createRedisLinkStore } from "./store-redis";

/** Only ever a throwaway Redis. */
const TEST_URL = process.env.TEST_REDIS_URL;
const DAY = 86_400_000;
const LIMITS = { open: 10, daily: 20 };
const HASH: Hex = `0x${"ab".repeat(32)}`;
const OTHER_HASH: Hex = `0x${"cd".repeat(32)}`;

interface Harness {
  store: LinkStore;
  expire(id: string): Promise<void>;
  remove(id: string): Promise<void>;
  block(id: string): Promise<void>;
  blockUser(userId: string): Promise<void>;
  setDisabled(on: boolean): Promise<void>;
  close(): Promise<void>;
}

function memoryHarness(): Harness {
  let ahead = 0;
  const store = createMemoryLinkStore(() => Date.now() + ahead);
  return {
    store,
    expire: async () => void (ahead += LINK_TTL_MS),
    remove: async () => void (ahead += LINK_TTL_MS + DELETE_AFTER_MS),
    block: async (id) => store.block(id),
    blockUser: async (userId) => store.blockUser(userId),
    setDisabled: async (on) => store.setDisabled(on),
    close: async () => {},
  };
}

async function connect() {
  const client = createClient({ url: TEST_URL });
  await client.connect();
  return client;
}

async function redisHarness(): Promise<Harness> {
  const client = await connect();
  return {
    store: createRedisLinkStore(client as never),
    expire: async (id) => void (await client.hSet(linkKey(id), "expiresAt", String(Date.now() - 1_000))),
    remove: async (id) => void (await client.del(linkKey(id))),
    block: async (id) => void (await client.hSet(linkKey(id), "blocked", "1")),
    blockUser: async (userId) => void (await client.set(linkBlockedKey(userId), "1")),
    setDisabled: async (on) => void (on ? await client.set(LINKS_DISABLED_KEY, "1") : await client.del(LINKS_DISABLED_KEY)),
    close: async () => void (await client.close()),
  };
}

const random = () => crypto.randomUUID().replaceAll("-", "");
const newUser = () => `did:privy:${random()}`;
const newWallet = (): Address => getAddress(`0x${(random() + random()).slice(0, 40)}`);
const newLink = (userId = newUser(), id = random()): NewLink => ({
  id,
  userId,
  address: "0xb84639552171E6F30c7a1f0F0E337dE57B31422C",
  units: 20_050_000n,
  name: "José Ñandú ❤️ 😀",
  salt: newSalt(),
  language: "es",
});
/** Lets the clock move, so creation order is unambiguous. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 3));

describe.each([
  { version: "memory", open: async () => memoryHarness(), skip: false },
  { version: "Redis", open: redisHarness, skip: !TEST_URL },
])("link store in $version", ({ open, skip }) => {
  describe.skipIf(skip)("contract", () => {
    let h: Harness;
    let store: LinkStore;
    beforeAll(async () => {
      h = await open();
      store = h.store;
    });
    afterAll(() => h?.close());

    async function created(userId?: string) {
      const link = newLink(userId);
      expect(await store.create(link, LIMITS)).toBe("created");
      return link;
    }
    async function attempted(id: string, wallet = newWallet(), fromBlock = 100n): Promise<LinkAttempt> {
      const result = await store.addAttempt(id, { wallet, fromBlock });
      if (!result.ok) throw new Error(result.reason);
      return result.attempt;
    }

    it("returns a link exactly as it was created", async () => {
      const link = await created();
      const { record, ownerBlocked, attempts, now } = (await store.get(link.id))!;
      expect(record).toEqual({
        ...link,
        createdAt: expect.any(Number),
        expiresAt: record.createdAt + LINK_TTL_MS,
        status: "open",
        blocked: false,
      });
      expect(now).toBeGreaterThanOrEqual(record.createdAt);
      expect(now - record.createdAt).toBeLessThan(5_000);
      expect({ ownerBlocked, attempts }).toEqual({ ownerBlocked: false, attempts: [] });
    });

    it("keeps a note, when there is one", async () => {
      const link = { ...newLink(), note: "Cena 🍕" };
      expect(await store.create(link, LIMITS)).toBe("created");
      expect((await store.get(link.id))?.record.note).toBe("Cena 🍕");
      expect((await store.get((await created()).id))?.record).not.toHaveProperty("note");
    });

    it("has nothing for an unknown id or user", async () => {
      const id = random();
      expect(await store.get(id)).toBeNull();
      expect(await store.list(newUser())).toEqual([]);
      expect(await store.addAttempt(id, { wallet: newWallet(), fromBlock: 1n })).toEqual({ ok: false, reason: "missing" });
      expect(await store.cancel(id, newUser())).toBe("missing");
      expect(await store.complete(id, { txHash: HASH, paidAt: 1 })).toBe(false);
      expect(await store.get(id)).toBeNull();
    });

    it("creates an id once, for one person", async () => {
      const link = await created();
      expect(await store.create(link, LIMITS)).toBe("exists");
      expect(await store.create({ ...link, userId: newUser() }, LIMITS)).toBe("taken");
      expect(await store.list(link.userId)).toHaveLength(1);
      expect((await store.get(link.id))!.record.userId).toBe(link.userId);
    });

    it("creates once when two requests race", async () => {
      const link = newLink();
      const results = await Promise.all([store.create(link, LIMITS), store.create(link, LIMITS)]);
      expect(results.sort()).toEqual(["created", "exists"]);
    });

    it("limits open links; cancelling, completing or repeating doesn't use the room", async () => {
      const userId = newUser();
      const links = [];
      for (let i = 0; i < 10; i++) links.push(await created(userId));
      expect(await store.create(newLink(userId), LIMITS)).toBe("open-limit");
      expect(await store.create(links[0], LIMITS)).toBe("exists");
      await store.cancel(links[0].id, userId);
      await created(userId);
      expect(await store.create(newLink(userId), LIMITS)).toBe("open-limit");
      await store.complete(links[1].id, { txHash: HASH, paidAt: 1 });
      await created(userId);
    });

    it("frees the room of an expired link", async () => {
      const userId = newUser();
      const link = await created(userId);
      expect(await store.create(newLink(userId), { open: 1, daily: 20 })).toBe("open-limit");
      await h.expire(link.id);
      expect(await store.create(newLink(userId), { open: 1, daily: 20 })).toBe("created");
    });

    it("limits links per day, cancelled ones included", async () => {
      const userId = newUser();
      for (let i = 0; i < 20; i++) {
        const link = await created(userId);
        expect(await store.create(link, LIMITS)).toBe("exists");
        await store.cancel(link.id, userId);
      }
      expect(await store.create(newLink(userId), LIMITS)).toBe("daily-limit");
    });

    it("lists newest first, 50 at most", async () => {
      const userId = newUser();
      const ids: string[] = [];
      for (let i = 0; i < 51; i++) {
        const link = newLink(userId);
        expect(await store.create(link, { open: 100, daily: 100 })).toBe("created");
        ids.unshift(link.id);
        await tick();
      }
      const listed = await store.list(userId);
      expect(listed.map((s) => s.record.id)).toEqual(ids.slice(0, 50));
      expect(listed[0]).toEqual({ ...(await store.get(ids[0]))!, now: listed[0].now });
    });

    it("drops deleted links from the list", async () => {
      const link = await created();
      await h.remove(link.id);
      expect(await store.list(link.userId)).toEqual([]);
      expect(await store.get(link.id)).toBeNull();
    });

    it("ends completed when cancel and complete race", async () => {
      for (let i = 0; i < 5; i++) {
        const link = await created();
        const cancel = () => store.cancel(link.id, link.userId);
        const complete = () => store.complete(link.id, { txHash: HASH, paidAt: 1 });
        await Promise.all(i % 2 ? [cancel(), complete()] : [complete(), cancel()]);
        expect((await store.get(link.id))!.record.status).toBe("completed");
      }
    });

    it("completes a cancelled link, once, keeping the first hash", async () => {
      const link = await created();
      await store.cancel(link.id, link.userId);
      expect(await store.complete(link.id, { txHash: HASH, paidAt: 1_800_000_000 })).toBe(true);
      expect(await store.complete(link.id, { txHash: OTHER_HASH, paidAt: 1_900_000_000 })).toBe(false);
      expect((await store.get(link.id))!.record).toMatchObject({
        status: "completed",
        txHash: HASH,
        completedAt: 1_800_000_000_000,
      });
      expect(await store.cancel(link.id, link.userId)).toBe("completed");
    });

    it("completes an expired link", async () => {
      const link = await created();
      await h.expire(link.id);
      expect(await store.complete(link.id, { txHash: HASH, paidAt: 1 })).toBe(true);
    });

    it("cancels only for the owner, and only before expiry", async () => {
      const link = await created();
      expect(await store.cancel(link.id, newUser())).toBe("not-owner");
      expect(await store.cancel(link.id, link.userId)).toBe("cancelled");
      expect(await store.cancel(link.id, link.userId)).toBe("cancelled");
      const late = await created();
      await h.expire(late.id);
      expect(await store.cancel(late.id, late.userId)).toBe("expired");
      expect((await store.get(late.id))!.record.status).toBe("open");
    });

    it("gives an attempt five minutes by the store's clock", async () => {
      const { id } = await created();
      const wallet = newWallet();
      const attempt = await attempted(id, wallet, 45_000_000n);
      const { attempts, now } = (await store.get(id))!;
      expect(attempts).toEqual([attempt]);
      expect(attempt).toMatchObject({ wallet, fromBlock: 45_000_000n, validBefore: attempt.createdAt + 300 });
      expect(Math.abs(now / 1_000 - attempt.createdAt)).toBeLessThan(5);
    });

    it("refuses attempts once closed", async () => {
      const wallet = newWallet();
      const closed = { ok: false, reason: "closed" };
      const cancelled = await created();
      await store.cancel(cancelled.id, cancelled.userId);
      expect(await store.addAttempt(cancelled.id, { wallet, fromBlock: 1n })).toEqual(closed);
      const completed = await created();
      await store.complete(completed.id, { txHash: HASH, paidAt: 1 });
      expect(await store.addAttempt(completed.id, { wallet, fromBlock: 1n })).toEqual(closed);
      const expired = await created();
      await h.expire(expired.id);
      expect(await store.addAttempt(expired.id, { wallet, fromBlock: 1n })).toEqual(closed);
    });

    it("refuses attempts on a blocked link or owner, but still completes", async () => {
      const link = await created();
      await h.block(link.id);
      expect(await store.addAttempt(link.id, { wallet: newWallet(), fromBlock: 1n })).toEqual({ ok: false, reason: "blocked" });
      expect((await store.get(link.id))!.record.blocked).toBe(true);
      expect(await store.complete(link.id, { txHash: HASH, paidAt: 1 })).toBe(true);

      const owned = await created();
      await h.blockUser(owned.userId);
      expect(await store.addAttempt(owned.id, { wallet: newWallet(), fromBlock: 1n })).toEqual({ ok: false, reason: "blocked" });
      expect(await store.create(newLink(owned.userId), LIMITS)).toBe("blocked");
      expect((await store.get(owned.id))!.ownerBlocked).toBe(true);
      expect((await store.list(owned.userId))[0].ownerBlocked).toBe(true);
    });

    it("holds 20 wallets; a known one can still try again", async () => {
      const { id } = await created();
      const wallets = Array.from({ length: 20 }, newWallet);
      let last!: LinkAttempt;
      for (const wallet of wallets) last = await attempted(id, wallet);
      expect(await store.addAttempt(id, { wallet: newWallet(), fromBlock: 1n })).toEqual({ ok: false, reason: "full" });
      last = await attempted(id, wallets[19]);
      await store.dropAttempt(id, last);
      await attempted(id);
      expect((await store.get(id))!.attempts).toHaveLength(20);
    });

    it("keeps the oldest block and newest deadline of a repeated attempt", async () => {
      const { id } = await created();
      const wallet = newWallet();
      const first = await attempted(id, wallet, 1_000n);
      await new Promise((resolve) => setTimeout(resolve, 1_100));
      const second = await attempted(id, wallet, 1_001n);
      expect(second.fromBlock).toBe(1_000n);
      expect(second.validBefore).toBeGreaterThan(first.validBefore);
      expect(await store.dropAttempt(id, first)).toBe(false);
      expect((await store.get(id))!.attempts).toEqual([second]);
      // 999 and 1000 also tell a numeric comparison from a text one.
      const third = await attempted(id, wallet, 999n);
      expect(third.fromBlock).toBe(999n);
      expect(await store.dropAttempt(id, third)).toBe(true);
      expect(await store.dropAttempt(id, third)).toBe(false);
      expect((await store.get(id))!.attempts).toEqual([]);
    });

    it("lets one caller verify at a time", async () => {
      const id = random();
      const claims = await Promise.all([store.claimVerify(id), store.claimVerify(id)]);
      expect(claims.sort()).toEqual([false, true]);
      expect(await store.claimVerify(random())).toBe(true);
    });

    it("reads the off switch", async () => {
      expect(await store.disabled()).toBe(false);
      await h.setDisabled(true);
      expect(await store.disabled()).toBe(true);
      await h.setDisabled(false);
      expect(await store.disabled()).toBe(false);
    });
  });
});

describe("link store clock, in memory", () => {
  it("expires at the exact time, frees the daily limit after 24 hours, deletes after 90 days", async () => {
    let now = 1_800_000_000_000;
    const store = createMemoryLinkStore(() => now);
    const link = newLink();
    const one = { open: 10, daily: 1 };
    await store.create(link, one);
    now += DAY - 1;
    expect(await store.create(newLink(link.userId), one)).toBe("daily-limit");
    now += 1;
    expect(await store.create(newLink(link.userId), one)).toBe("created");

    now = 1_800_000_000_000 + LINK_TTL_MS - 1;
    expect((await store.addAttempt(link.id, { wallet: newWallet(), fromBlock: 1n })).ok).toBe(true);
    now += 1;
    expect(await store.cancel(link.id, link.userId)).toBe("expired");
    now += DELETE_AFTER_MS - 1;
    expect(await store.get(link.id)).not.toBeNull();
    now += 1;
    expect(await store.get(link.id)).toBeNull();
  });

  it("frees the verify claim after 5 seconds", async () => {
    let now = 0;
    const store = createMemoryLinkStore(() => now);
    expect(await store.claimVerify("a")).toBe(true);
    now = 4_999;
    expect(await store.claimVerify("a")).toBe(false);
    now = 5_000;
    expect(await store.claimVerify("a")).toBe(true);
  });
});

describe.skipIf(!TEST_URL)("link store cleanup, in Redis", () => {
  it("deletes link, attempts and list 90 days after expiry", async () => {
    const client = await connect();
    const store = createRedisLinkStore(client as never);
    const link = newLink();
    await store.create(link, LIMITS);
    await store.addAttempt(link.id, { wallet: newWallet(), fromBlock: 1n });
    await store.complete(link.id, { txHash: HASH, paidAt: 1 });
    const { expiresAt } = (await store.get(link.id))!.record;
    for (const key of [linkKey(link.id), linkAttemptsKey(link.id), linksKey(link.userId)]) {
      expect(await client.pExpireTime(key)).toBe(expiresAt + DELETE_AFTER_MS);
    }
    await client.del(linkKey(link.id));
    await store.list(link.userId);
    expect(await client.zCard(linksKey(link.userId))).toBe(0);
    await client.close();
  });
});

describe("reading altered data from Redis", () => {
  const link = newLink();
  const FIELDS = {
    id: link.id, userId: link.userId, address: link.address, units: "20050000", name: link.name, salt: link.salt,
    language: "es", createdAt: "1800000000000", expiresAt: "1800604800000", status: "open",
  };
  const reply = (change: Record<string, string> = {}, attempts: string[] = []) =>
    [link.id, Object.entries({ ...FIELDS, ...change }).flat(), 0, attempts, 1_800_000_000_000];
  const storeWith = (answer: unknown) => createRedisLinkStore({ eval: async () => answer } as never);

  it.each<[string, Record<string, string>, string[]?]>([
    ["units", { units: "abc" }],
    ["no units", { units: "" }],
    ["expiry", { expiresAt: "soon" }],
    ["creation date", { createdAt: "-1" }],
    ["status", { status: "opened" }],
    ["completion without a date", { status: "completed" }],
    ["attempt", {}, ["0xabc", "5:x:7"]],
  ])("marks it unreadable: %s", async (_name, change, attempts) => {
    expect(await storeWith(reply(change, attempts)).get(link.id)).toMatchObject({ unreadable: true, record: { id: link.id } });
    const listed = await storeWith([reply(change, attempts), reply()]).list(link.userId);
    expect(listed.map((each) => each.unreadable)).toEqual([true, undefined]);
  });

  it("identifies a link by the id it was looked up by", async () => {
    expect((await storeWith(reply({ id: "other" })).get(link.id))!.record.id).toBe(link.id);
    expect((await storeWith([reply({ id: "other" })]).list(link.userId))[0].record.id).toBe(link.id);
  });
});

describe("getLinkStore", () => {
  it("uses memory locally, one for all callers, and nothing in production", async () => {
    const store = await getLinkStore({});
    expect(store).not.toBeNull();
    expect(await getLinkStore({})).toBe(store);
    expect(await getLinkStore({ VERCEL_ENV: "production" })).toBeNull();
  });

  it("shares the memory store between separately bundled copies", async () => {
    const store = await getLinkStore({});
    vi.resetModules();
    const copy = await import("./store");
    expect(copy.getLinkStore).not.toBe(getLinkStore);
    expect(await copy.getLinkStore({})).toBe(store);
  });
});
