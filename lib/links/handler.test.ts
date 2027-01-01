import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encodeAbiParameters, encodeEventTopics, erc20Abi, getAddress, type Address, type Hex, type Log } from "viem";
import { USDC_ADDRESS_BASE } from "../usdc";
import { AUTHORIZATION_USED, type LinkChain } from "./chain";
import { DeadlineError } from "./deadline";
import { linkIdFor, linkNonce, newSalt } from "./fingerprint";
import { cancelLink, createLink, listLinks, previewLink, readLink, registerAttempt, verifyLink, type LinkDeps } from "./handler";
import { DAY_MS, LINK_TTL_MS } from "./keys";
import { readLinkLimits } from "./limits";
import { logLink } from "./log";
import type { LinkSnapshot } from "./store";
import { createMemoryLinkStore } from "./store-memory";

const wallet = (byte: string) => getAddress(`0x${byte.repeat(20)}`);
const ANA = wallet("a1");
const BEA = wallet("be");
const MARIO = wallet("c3");
const OWNER = "did:privy:mario";
const PAYER = "did:privy:ana";
const HASH: Hex = `0x${"ab".repeat(32)}`;
const START = 1_800_000_000_000;
const LIMITS = readLinkLimits({});

let now: number;
const seconds = () => Math.floor(now / 1_000);
/** One block per second since START, from block 1000. */
const blockNow = () => BigInt(seconds() - START / 1_000) + 1_000n;
const timeOf = (block: bigint) => Number(block) - 1_000 + START / 1_000;

type Payment = { wallet: Address; block: bigint; hash: Hex; logs: Log[] };

/** Answers by block, like Base: an authorization is unused before its block and used from then on. */
function fakeChain() {
  const payments: Payment[] = [];
  const of = (who: Address, nonce: Hex) =>
    payments.find((p) => p.wallet === who && p.logs.some((log) => log.topics[2] === nonce));
  const chain = {
    head: vi.fn(async () => ({ number: blockNow(), timestamp: seconds() })),
    authorizationUsed: vi.fn(async (who: Address, nonce: Hex, atBlock: bigint) => {
      const payment = of(who, nonce);
      return payment !== undefined && atBlock >= payment.block;
    }),
    usedLogs: vi.fn(async (who: Address, nonce: Hex, block: bigint) => {
      const payment = of(who, nonce);
      return payment?.block === block ? [{ txHash: payment.hash }] : [];
    }),
    receipt: vi.fn(async (hash: Hex) => {
      const payment = payments.find((p) => p.hash === hash);
      return payment ? { status: "success" as const, blockNumber: payment.block, logs: payment.logs } : null;
    }),
    timestampOf: vi.fn(async (block: bigint) => timeOf(block)),
  } satisfies LinkChain;
  return {
    ...chain,
    pay(id: string, from: Address, { units = 20_000_000n, hash = HASH } = {}) {
      const logs = [
        {
          address: USDC_ADDRESS_BASE,
          topics: encodeEventTopics({ abi: [AUTHORIZATION_USED], eventName: "AuthorizationUsed", args: { authorizer: from, nonce: linkNonce(id) } }),
          data: "0x",
        },
        {
          address: USDC_ADDRESS_BASE,
          topics: encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from, to: MARIO } }),
          data: encodeAbiParameters([{ type: "uint256" }], [units]),
        },
      ] as unknown as Log[];
      payments.push({ wallet: from, block: blockNow(), hash, logs });
    },
    fail() {
      for (const method of Object.values(chain)) method.mockRejectedValue(new Error(`rpc https://rpc.example/key ${ANA}`));
    },
    calls: () => Object.values(chain).reduce((total, method) => total + method.mock.calls.length, 0),
  };
}

function setup(overrides: Partial<LinkDeps> = {}) {
  const store = createMemoryLinkStore(() => now);
  const chain = fakeChain();
  const deps = {
    store,
    chain: chain as LinkChain,
    limits: LIMITS,
    envDisabled: false,
    ownsWallet: vi.fn(async (userId: string, address: Address) => address === (userId === OWNER ? MARIO : userId === PAYER ? ANA : BEA)),
    allowVerify: vi.fn(async () => true),
    log: vi.fn(logLink),
  };
  Object.assign(deps, overrides);
  return { store, chain, deps };
}

function draft({ units = 20_000_000n, name = "Mario", address = MARIO, salt = newSalt() } = {}) {
  return { id: linkIdFor({ address, units, name, salt }), units: units.toString(), name, address, salt, language: "es" };
}

type Setup = ReturnType<typeof setup>;
async function created(s: Setup, fields?: Parameters<typeof draft>[0]) {
  const body = draft(fields);
  expect((await createLink(body, OWNER, s.deps)).status).toBe(201);
  return body.id;
}
const attempt = (s: Setup, id: string, userId = PAYER, from: Address = ANA) => registerAttempt(id, { wallet: from }, userId, s.deps);

/** Changes what the store returns, as someone with access to Redis could. */
function alter(s: Setup, change: Partial<LinkSnapshot["record"]>) {
  const { get, list } = s.store;
  const altered = (snapshot: LinkSnapshot) => ({ ...snapshot, record: { ...snapshot.record, ...change } });
  s.store.get = async (id) => {
    const found = await get(id);
    return found && altered(found);
  };
  s.store.list = async (userId) => (await list(userId)).map(altered);
}

const fail = (status: number, error: string) => ({ status, body: { error } });
let consoles: ReturnType<typeof vi.spyOn>[];
const logged = () => JSON.stringify(consoles.flatMap((spy) => spy.mock.calls));

beforeEach(() => {
  now = START;
  consoles = (["log", "info", "warn", "error"] as const).map((method) => vi.spyOn(console, method).mockImplementation(() => {}));
});
afterEach(() => void vi.restoreAllMocks());

describe("createLink", () => {
  it("creates once, and repeating returns the same link", async () => {
    const s = setup();
    const body = draft();
    const first = await createLink(body, OWNER, s.deps);
    expect(first).toEqual({
      status: 201,
      body: {
        link: {
          id: body.id, createdAt: START, status: "open", name: "Mario", units: "20000000", address: MARIO, salt: body.salt,
          expiresAt: START + LINK_TTL_MS, pending: false, serverNow: START,
        },
      },
    });
    now += 5_000;
    expect(await createLink(body, OWNER, s.deps)).toMatchObject({ status: 200, body: { link: { id: body.id, createdAt: START } } });
    expect(await s.store.list(OWNER)).toHaveLength(1);
  });

  it("keeps what the money is for, on the open link and on the owner's list", async () => {
    const s = setup();
    const { language, ...plain } = draft();
    const fields = { ...plain, note: "Cena" };
    const id = linkIdFor({ ...fields, units: 20_000_000n });
    expect(await createLink({ ...fields, id, language }, OWNER, s.deps)).toMatchObject({ status: 201, body: { link: { note: "Cena" } } });
    expect(await readLink(id, s.deps)).toMatchObject({ body: { link: { status: "open", note: "Cena" } } });

    await cancelLink(id, OWNER, s.deps);
    expect((await readLink(id, s.deps)).body.link).not.toHaveProperty("note");
    expect(await listLinks(OWNER, s.deps)).toMatchObject({ body: { links: [{ status: "cancelled", note: "Cena" }] } });
  });

  it("refuses a note that is not allowed, not text, or not in the fingerprint", async () => {
    const s = setup();
    const create = (note: unknown) => createLink({ ...draft(), note }, OWNER, s.deps);
    expect(await create("www.x.com")).toEqual(fail(400, "note-not-allowed"));
    expect(await create(5)).toEqual(fail(400, "invalid"));
    expect(await create("Cena")).toEqual(fail(400, "invalid"));
    expect(await s.store.list(OWNER)).toEqual([]);
  });

  it("gives an altered note away", async () => {
    const s = setup();
    const id = await created(s);
    alter(s, { note: "Renta" });
    expect(await readLink(id, s.deps)).toEqual(fail(409, "tampered"));
  });

  it("accepts a lowercase address and stores it checksummed", async () => {
    const s = setup();
    const body = draft();
    expect((await createLink({ ...body, address: MARIO.toLowerCase() }, OWNER, s.deps)).status).toBe(201);
    expect((await s.store.get(body.id))?.record.address).toBe(MARIO);
  });

  it.each<[string, Record<string, unknown>]>([
    ["a fingerprint of other data", { units: "21000000" }],
    ["a malformed id", { id: "abc" }],
    ["too little", { units: "990000" }],
    ["a bad address", { address: "0x12" }],
    ["a bad salt", { salt: "0x12" }],
    ["an unknown language", { language: "fr" }],
    ["an empty name", { name: "  " }],
    ["a name that is not text", { name: 5 }],
  ])("rejects %s", async (_name, change) => {
    const s = setup();
    expect(await createLink({ ...draft(), ...change }, OWNER, s.deps)).toEqual(fail(400, "invalid"));
    expect(await s.store.list(OWNER)).toEqual([]);
  });

  it("rejects a body that is not an object", async () => {
    for (const body of [null, "x", []]) expect(await createLink(body, OWNER, setup().deps)).toEqual(fail(400, "invalid"));
  });

  it("names a forbidden name", async () => {
    expect(await createLink(draft({ name: "Soporte Ruma" }), OWNER, setup().deps)).toEqual(fail(400, "name-not-allowed"));
  });

  it("rejects someone else's wallet", async () => {
    expect(await createLink(draft(), PAYER, setup().deps)).toEqual(fail(403, "not-your-wallet"));
  });

  it("refuses a blocked person without saying why", async () => {
    const s = setup();
    s.store.blockUser(OWNER);
    expect(await createLink(draft(), OWNER, s.deps)).toEqual(fail(403, "blocked"));
  });

  it("applies the open and daily limits", async () => {
    const s = setup({ limits: { ...LIMITS, open: 1, daily: 2 } });
    const first = await created(s);
    expect(await createLink(draft(), OWNER, s.deps)).toEqual(fail(409, "open-limit"));
    await cancelLink(first, OWNER, s.deps);
    await cancelLink(await created(s), OWNER, s.deps);
    expect(await createLink(draft(), OWNER, s.deps)).toEqual(fail(409, "daily-limit"));
    now += DAY_MS;
    await created(s);
  });

  it("rejects an id another person already used", async () => {
    const s = setup({ ownsWallet: async () => true });
    const body = draft();
    await createLink(body, OWNER, s.deps);
    expect(await createLink(body, PAYER, s.deps)).toEqual(fail(409, "invalid"));
  });
});

describe("readLink and listLinks", () => {
  it("never touch Base", async () => {
    const s = setup();
    const id = await created(s);
    await attempt(s, id);
    const before = s.chain.calls();
    expect(await readLink(id, s.deps)).toMatchObject({ status: 200, body: { link: { status: "open", pending: true, address: MARIO } } });
    expect(await listLinks(OWNER, s.deps)).toMatchObject({ status: 200, body: { links: [{ id, createdAt: START, pending: true }] } });
    expect(s.chain.calls()).toBe(before);
  });

  it("never reveal the owner or who tried", async () => {
    const s = setup();
    const id = await created(s);
    await attempt(s, id);
    const text = JSON.stringify([await readLink(id, s.deps), await listLinks(OWNER, s.deps)]);
    for (const secret of [OWNER, PAYER, ANA]) expect(text).not.toContain(secret);
  });

  it("answers 404 for a malformed or unknown id", async () => {
    const { deps } = setup();
    for (const id of ["abc", draft().id]) expect(await readLink(id, deps)).toEqual(fail(404, "not-found"));
  });

  it.each([{ units: 30_000_000n }, { address: BEA }, { name: "Mari0" }, { salt: newSalt() }])("withholds an altered link and alerts (%#)", async (change) => {
    const s = setup();
    const id = await created(s);
    await attempt(s, id);
    alter(s, change);
    const calls = s.chain.calls();
    expect(await readLink(id, s.deps)).toEqual(fail(409, "tampered"));
    expect(await verifyLink(id, null, s.deps)).toEqual(fail(409, "tampered"));
    expect(await attempt(s, id)).toEqual(fail(409, "tampered"));
    expect(await listLinks(OWNER, s.deps)).toEqual({ status: 200, body: { links: [] } });
    expect(s.chain.calls()).toBe(calls);
    expect(console.error).toHaveBeenCalledTimes(4);
    expect(JSON.parse(vi.mocked(console.error).mock.calls[0][0])).toEqual({ tag: "links", event: "tampered", alert: true, link: id.slice(0, 6) });
  });

  it("treats an unreadable link as altered, without hiding the others", async () => {
    const s = setup();
    const [first, second] = [await created(s), await created(s)];
    const { get, list } = s.store;
    const mark = (each: LinkSnapshot): LinkSnapshot => (each.record.id === first ? { ...each, unreadable: true } : each);
    s.store.get = async (id) => mark((await get(id))!);
    s.store.list = async (userId) => (await list(userId)).map(mark);
    expect(await readLink(first, s.deps)).toEqual(fail(409, "tampered"));
    expect(await listLinks(OWNER, s.deps)).toMatchObject({ status: 200, body: { links: [{ id: second }] } });
    expect(console.error).toHaveBeenCalledTimes(2);
    expect(vi.mocked(console.error).mock.lastCall![0]).toContain('"alert":true');
  });

  it("lists nothing for someone without links", async () => {
    expect(await listLinks(PAYER, setup().deps)).toEqual({ status: 200, body: { links: [] } });
  });
});

describe("previewLink", () => {
  it("gives what anyone may see and the language it was made in, without Base or changes", async () => {
    const s = setup();
    const id = await created(s);
    await attempt(s, id);
    const calls = s.chain.calls();
    const before = await s.store.get(id);
    expect(await previewLink(id, s.deps)).toMatchObject({ language: "es", link: { status: "open", name: "Mario", units: "20000000" } });
    expect(s.chain.calls()).toBe(calls);
    expect(s.deps.allowVerify).not.toHaveBeenCalled();
    expect(await s.store.get(id)).toEqual(before);
  });

  it("gives nothing for an unknown, altered or unreadable link", async () => {
    const s = setup();
    const id = await created(s);
    for (const missing of ["abc", draft().id]) expect(await previewLink(missing, s.deps)).toBeNull();
    alter(s, { units: 30_000_000n });
    expect(await previewLink(id, s.deps)).toBeNull();
    expect(console.error).toHaveBeenCalledTimes(1);
    // The id doesn't cover the language.
    alter(s, { units: 20_000_000n, language: "xx" as "es" });
    expect(await previewLink(id, s.deps)).toBeNull();
    s.store.get = async () => ({ unreadable: true }) as LinkSnapshot;
    expect(await previewLink(id, s.deps)).toBeNull();
  });

  it("gives nothing while links are off, or when the store fails", async () => {
    const s = setup();
    const id = await created(s);
    expect(await previewLink(id, { ...s.deps, envDisabled: true })).toBeNull();
    s.store.setDisabled(true);
    expect(await previewLink(id, s.deps)).toBeNull();
    s.store.setDisabled(false);
    s.store.get = async () => {
      throw new Error(`redis://secret ${id}`);
    };
    expect(await previewLink(id, s.deps)).toBeNull();
    expect(logged()).not.toContain(id);
    expect(logged()).not.toContain("secret");
  });
});

describe("registerAttempt", () => {
  it("returns the store's deadline and the block read before", async () => {
    const s = setup();
    const id = await created(s);
    expect(await attempt(s, id)).toEqual({ status: 200, body: { validBefore: seconds() + 300, fromBlock: "1000" } });
  });

  it("counts two casings of a wallet as one, keeping the oldest block and the newest deadline", async () => {
    const s = setup();
    const id = await created(s);
    await attempt(s, id, PAYER, ANA.toLowerCase() as Address);
    now += 60_000;
    expect(await attempt(s, id)).toEqual({ status: 200, body: { validBefore: seconds() + 300, fromBlock: "1000" } });
    expect((await s.store.get(id))?.attempts.map((each) => each.wallet)).toEqual([ANA]);
  });

  it("refuses a link that is not open", async () => {
    const s = setup();
    const cancelled = await created(s);
    await cancelLink(cancelled, OWNER, s.deps);
    const expired = await created(s);
    now += LINK_TTL_MS;
    for (const id of [cancelled, expired]) expect(await attempt(s, id)).toEqual(fail(409, "closed"));
  });

  it("refuses the link's own wallet, another person's, a bad one, and a blocked link", async () => {
    const s = setup();
    const id = await created(s);
    expect(await attempt(s, id, OWNER, MARIO.toLowerCase() as Address)).toEqual(fail(400, "own-link"));
    expect(await attempt(s, id, PAYER, BEA)).toEqual(fail(403, "not-your-wallet"));
    expect(await registerAttempt(id, { wallet: "0x1" }, PAYER, s.deps)).toEqual(fail(400, "invalid"));
    expect(await registerAttempt(id, null, PAYER, s.deps)).toEqual(fail(400, "invalid"));
    expect(await attempt(s, draft().id)).toEqual(fail(404, "not-found"));
    s.store.block(id);
    expect(await attempt(s, id)).toEqual(fail(403, "blocked"));
    expect((await s.store.get(id))?.attempts).toEqual([]);
  });

  it("writes nothing when Base is down", async () => {
    const s = setup();
    const id = await created(s);
    s.chain.fail();
    expect(await attempt(s, id)).toEqual(fail(503, "unavailable"));
    expect((await s.store.get(id))?.attempts).toEqual([]);
  });

  it("resolves the wallet's expired attempt first: paid closes the link", async () => {
    const s = setup();
    const id = await created(s);
    await attempt(s, id);
    now += 30_000;
    s.chain.pay(id, ANA);
    now += 700_000;
    expect(await attempt(s, id)).toEqual(fail(409, "closed"));
    expect((await s.store.get(id))?.record).toMatchObject({ status: "completed", txHash: HASH, completedAt: START + 30_000 });
  });

  it("starts afresh after an expired attempt that never ran", async () => {
    const s = setup();
    const id = await created(s);
    await attempt(s, id);
    now += 700_000;
    expect(await attempt(s, id)).toEqual({ status: 200, body: { validBefore: seconds() + 300, fromBlock: "1700" } });
  });

  it("writes nothing while the expired attempt has no answer", async () => {
    const s = setup();
    const id = await created(s);
    await attempt(s, id);
    now += 700_000;
    const before = (await s.store.get(id))?.attempts;
    // The node lags behind the store's clock.
    s.chain.head.mockResolvedValueOnce({ number: 1_250n, timestamp: seconds() - 450 });
    expect(await attempt(s, id)).toEqual(fail(503, "unavailable"));
    s.chain.authorizationUsed.mockRejectedValueOnce(new Error("rpc"));
    expect(await attempt(s, id)).toEqual(fail(503, "unavailable"));
    expect((await s.store.get(id))?.attempts).toEqual(before);
  });

  describe("with someone else's attempt", () => {
    const BEA_USER = "did:privy:bea";
    async function tried(overrides?: Partial<LinkDeps>) {
      const s = setup(overrides);
      const id = await created(s);
      await attempt(s, id);
      return { s, id };
    }
    const paidDaysAgo = async (overrides?: Partial<LinkDeps>) => {
      const { s, id } = await tried(overrides);
      now += 5_000;
      s.chain.pay(id, ANA);
      now += 3 * DAY_MS;
      return { s, id };
    };

    it("closes when it was paid and the notice never arrived", async () => {
      const { s, id } = await paidDaysAgo();
      expect(await attempt(s, id, BEA_USER, BEA)).toEqual(fail(409, "closed"));
      expect((await s.store.get(id))?.record).toMatchObject({ status: "completed", txHash: HASH, completedAt: START + 5_000 });
    });

    it("closes when it was paid and the server's node was behind at the notice", async () => {
      const { s, id } = await tried();
      now += 5_000;
      s.chain.pay(id, ANA);
      s.chain.receipt.mockResolvedValueOnce(null);
      s.chain.head.mockResolvedValueOnce({ number: 1_000n, timestamp: seconds() - 5 });
      expect(await verifyLink(id, { hash: HASH }, s.deps)).toMatchObject({ body: { link: { status: "open", pending: true } } });
      now += 60_000;
      expect(await attempt(s, id, BEA_USER, BEA)).toEqual(fail(409, "closed"));
    });

    it("closes even if saving the payment fails", async () => {
      const { s, id } = await paidDaysAgo();
      s.store.complete = async () => Promise.reject(new DeadlineError());
      expect(await attempt(s, id, BEA_USER, BEA)).toEqual(fail(409, "closed"));
    });

    it("lets this person send while it is alive and unpaid", async () => {
      const { s, id } = await tried();
      now += 60_000;
      expect(await attempt(s, id, BEA_USER, BEA)).toEqual({ status: 200, body: { validBefore: seconds() + 300, fromBlock: "1060" } });
      expect((await s.store.get(id))?.attempts.map((each) => each.wallet)).toEqual([ANA, BEA]);
    });

    it("lets this person send when its check fails, or is over the total cap", async () => {
      const { s, id } = await paidDaysAgo();
      s.chain.authorizationUsed.mockRejectedValueOnce(new Error("rpc"));
      expect((await attempt(s, id, BEA_USER, BEA)).status).toBe(200);

      const capped = await paidDaysAgo({ allowVerify: async () => false });
      expect((await attempt(capped.s, capped.id, BEA_USER, BEA)).status).toBe(200);
      expect(capped.s.chain.authorizationUsed).not.toHaveBeenCalled();
    });

    it("waits 8 seconds for it at most", async () => {
      const { s, id } = await tried();
      s.chain.authorizationUsed.mockReturnValue(new Promise(() => {}));
      vi.useFakeTimers();
      try {
        let done = false;
        const answer = attempt(s, id, BEA_USER, BEA).finally(() => (done = true));
        await vi.advanceTimersByTimeAsync(7_900);
        expect(done).toBe(false);
        await vi.advanceTimersByTimeAsync(200);
        expect((await answer).status).toBe(200);
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it("reads Base a bounded number of times, however many there are", async () => {
      const others = Array.from({ length: 19 }, (_, i) => wallet((0x10 + i).toString(16)));
      const crowd = async (spent: boolean) => {
        const s = setup();
        const id = await created(s);
        for (const other of others) {
          await s.store.addAttempt(id, { wallet: other, fromBlock: 1_000n });
          // Used for another amount: each one takes a search.
          if (spent) s.chain.pay(id, other, { units: 1n, hash: `0x${other.slice(2, 4).repeat(32)}` });
        }
        now += 3 * DAY_MS;
        expect((await attempt(s, id)).status).toBe(200);
        return s.chain.calls();
      };
      expect(await crowd(false)).toBe(20);
      expect(await crowd(true)).toBeLessThanOrEqual(121);
    });
  });

  describe("on a full link", () => {
    const others = Array.from({ length: 20 }, (_, i) => wallet((0x10 + i).toString(16)));
    async function full() {
      const s = setup();
      const id = await created(s);
      for (const other of others) await s.store.addAttempt(id, { wallet: other, fromBlock: 1_000n });
      return { s, id };
    }

    it("is busy while the attempts are alive", async () => {
      const { s, id } = await full();
      expect(await attempt(s, id)).toEqual(fail(409, "busy"));
    });

    it("makes room by dropping the dead ones, even if one check fails", async () => {
      const { s, id } = await full();
      now += 700_000;
      s.chain.authorizationUsed.mockRejectedValueOnce(new Error("rpc"));
      expect((await attempt(s, id)).status).toBe(200);
      expect((await s.store.get(id))?.attempts.map((each) => each.wallet)).toEqual([others[0], ANA]);
    });

    it("closes when one of them had paid", async () => {
      const { s, id } = await full();
      s.chain.pay(id, others[3]);
      now += 700_000;
      expect(await attempt(s, id)).toEqual(fail(409, "closed"));
    });
  });
});

describe("verifyLink", () => {
  it("completes by hash", async () => {
    const s = setup();
    const id = await created(s);
    await attempt(s, id);
    now += 5_000;
    s.chain.pay(id, ANA);
    expect(await verifyLink(id, { hash: HASH }, s.deps)).toEqual({
      status: 200,
      body: { link: { status: "completed", name: "Mario", units: "20000000", completedAt: now, serverNow: now } },
    });
    expect(s.chain.usedLogs).not.toHaveBeenCalled();
  });

  it("finds the payment without a hash, also after cancelling or expiring", async () => {
    const s = setup();
    const id = await created(s);
    await attempt(s, id);
    await cancelLink(id, OWNER, s.deps);
    now += 5_000;
    s.chain.pay(id, ANA);
    now += LINK_TTL_MS;
    expect(await verifyLink(id, {}, s.deps)).toMatchObject({ status: 200, body: { link: { status: "completed", completedAt: START + 5_000 } } });
  });

  it("completes once with two notices at the same time, and the one that didn't check learns it later", async () => {
    const s = setup();
    const id = await created(s);
    await attempt(s, id);
    s.chain.pay(id, ANA);
    const answers = await Promise.all([1, 2].map(() => verifyLink(id, { hash: HASH }, s.deps)));
    expect(answers.map(({ status }) => status)).toEqual([200, 200]);
    expect(s.deps.log.mock.calls.filter(([event]) => event === "completed")).toHaveLength(1);
    expect(s.chain.receipt).toHaveBeenCalledTimes(1);
    now += 6_000;
    expect(await verifyLink(id, { hash: HASH }, s.deps)).toMatchObject({ body: { link: { status: "completed" } } });
  });

  it("rejects a hash from a wallet without an attempt, and changes nothing", async () => {
    const s = setup();
    const id = await created(s);
    s.chain.pay(id, BEA);
    expect(await verifyLink(id, { hash: HASH }, s.deps)).toEqual(fail(400, "invalid"));
    expect(s.chain.calls()).toBe(0);
    await attempt(s, id);
    const before = await s.store.get(id);
    expect(await verifyLink(id, { hash: HASH }, s.deps)).toEqual(fail(400, "invalid"));
    expect(await s.store.get(id)).toEqual(before);
  });

  it("still finds the real payment when the hash is wrong", async () => {
    const s = setup();
    const id = await created(s);
    await attempt(s, id);
    s.chain.pay(id, BEA, { hash: `0x${"cd".repeat(32)}` });
    s.chain.pay(id, ANA);
    expect(await verifyLink(id, { hash: `0x${"cd".repeat(32)}` }, s.deps)).toMatchObject({ status: 200, body: { link: { status: "completed" } } });
  });

  it("keeps waiting for a hash the network has not seen", async () => {
    const s = setup();
    const id = await created(s);
    await attempt(s, id);
    expect(await verifyLink(id, { hash: HASH }, s.deps)).toMatchObject({ status: 200, body: { link: { status: "open", pending: true } } });
  });

  it("rejects a malformed hash and an unknown link", async () => {
    const s = setup();
    const id = await created(s);
    await attempt(s, id);
    for (const hash of ["0x12", 5, "", HASH.slice(0, -1)]) expect(await verifyLink(id, { hash }, s.deps)).toEqual(fail(400, "invalid"));
    for (const missing of ["abc", draft().id]) expect(await verifyLink(missing, null, s.deps)).toEqual(fail(404, "not-found"));
  });

  it("does not ask Base without attempts, or once completed", async () => {
    const s = setup();
    const id = await created(s);
    expect(await verifyLink(id, null, s.deps)).toMatchObject({ status: 200, body: { link: { status: "open", pending: false } } });
    await s.store.addAttempt(id, { wallet: ANA, fromBlock: 1n });
    await s.store.complete(id, { txHash: HASH, paidAt: seconds() });
    expect(await verifyLink(id, { hash: HASH }, s.deps)).toMatchObject({ status: 200, body: { link: { status: "completed" } } });
    expect(s.chain.calls()).toBe(0);
    expect(s.deps.allowVerify).not.toHaveBeenCalled();
  });

  it("answers with what is stored within 5 seconds, or over the total cap", async () => {
    const s = setup();
    const id = await created(s);
    await attempt(s, id);
    await verifyLink(id, null, s.deps);
    s.chain.pay(id, ANA);
    const calls = s.chain.calls();
    const stored = { status: 200, body: { link: { status: "open", pending: true } } };
    expect(await verifyLink(id, { hash: HASH }, s.deps)).toMatchObject(stored);
    expect(s.deps.allowVerify).toHaveBeenCalledTimes(1);
    now += 5_000;
    s.deps.allowVerify.mockResolvedValueOnce(false);
    expect(await verifyLink(id, { hash: HASH }, s.deps)).toMatchObject(stored);
    expect(s.chain.calls()).toBe(calls);
    now += 5_000;
    expect(await verifyLink(id, { hash: HASH }, s.deps)).toMatchObject({ body: { link: { status: "completed" } } });
  });

  it("stays pending when Base is down, even past the deadline", async () => {
    const s = setup();
    const id = await created(s);
    await attempt(s, id);
    now += 700_000;
    s.chain.fail();
    for (const body of [null, { hash: HASH }]) {
      expect(await verifyLink(id, body, s.deps)).toMatchObject({ status: 200, body: { link: { status: "open", pending: true } } });
      now += 5_000;
    }
  });

  it("checks each attempt on its own", async () => {
    const s = setup();
    const id = await created(s);
    await attempt(s, id);
    await attempt(s, id, "did:privy:bea", BEA);
    s.chain.pay(id, BEA);
    s.chain.authorizationUsed.mockRejectedValueOnce(new Error("rpc"));
    expect(await verifyLink(id, null, s.deps)).toMatchObject({ body: { link: { status: "completed" } } });
  });

  it("drops an attempt that can no longer run", async () => {
    const s = setup();
    const id = await created(s);
    await attempt(s, id);
    now += 700_000;
    expect(await verifyLink(id, null, s.deps)).toMatchObject({ body: { link: { status: "open", pending: false } } });
  });

  it("works on a blocked link and with everything off", async () => {
    const s = setup({ envDisabled: true });
    const { deps } = s;
    const body = draft();
    await createLink(body, OWNER, { ...deps, envDisabled: false });
    await registerAttempt(body.id, { wallet: ANA }, PAYER, { ...deps, envDisabled: false });
    s.store.setDisabled(true);
    s.store.block(body.id);
    s.chain.pay(body.id, ANA);
    expect(await verifyLink(body.id, { hash: HASH }, deps)).toEqual({ status: 200, body: { link: { status: "blocked", serverNow: now } } });
    expect((await s.store.get(body.id))?.record.status).toBe("completed");
  });
});

describe("cancelLink", () => {
  it("cancels, and repeating is harmless", async () => {
    const s = setup();
    const id = await created(s);
    for (let i = 0; i < 2; i++) expect(await cancelLink(id, OWNER, s.deps)).toMatchObject({ status: 200, body: { link: { status: "cancelled" } } });
    expect(s.chain.calls()).toBe(0);
  });

  it("answers completed when the payment is already there", async () => {
    const s = setup();
    const id = await created(s);
    await attempt(s, id);
    s.chain.pay(id, ANA);
    expect(await cancelLink(id, OWNER, s.deps)).toMatchObject({ status: 200, body: { link: { status: "completed" } } });
  });

  it("cancels anyway when Base is down, and a payment seen later wins", async () => {
    const s = setup();
    const id = await created(s);
    await attempt(s, id);
    s.chain.pay(id, ANA);
    s.deps.chain = { ...s.chain, head: async () => Promise.reject(new Error("rpc")) };
    expect(await cancelLink(id, OWNER, s.deps)).toMatchObject({ status: 200, body: { link: { status: "cancelled", pending: true } } });
    s.deps.chain = s.chain;
    expect(await verifyLink(id, null, s.deps)).toMatchObject({ body: { link: { status: "completed" } } });
  });

  it("cancels after 20 seconds when Base never answers", async () => {
    const s = setup();
    const id = await created(s);
    await attempt(s, id);
    s.chain.head.mockReturnValue(new Promise(() => {}));
    vi.useFakeTimers();
    try {
      let done = false;
      const answer = cancelLink(id, OWNER, s.deps).finally(() => (done = true));
      await vi.advanceTimersByTimeAsync(19_900);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(200);
      expect(await answer).toMatchObject({ status: 200, body: { link: { status: "cancelled", pending: true } } });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancels without checking over the total cap", async () => {
    const s = setup({ allowVerify: async () => false });
    const id = await created(s);
    await attempt(s, id);
    const calls = s.chain.calls();
    expect(await cancelLink(id, OWNER, s.deps)).toMatchObject({ body: { link: { status: "cancelled" } } });
    expect(s.chain.calls()).toBe(calls);
  });

  it("leaves an expired link as it is, without asking Base", async () => {
    const s = setup();
    const id = await created(s);
    await attempt(s, id);
    now += LINK_TTL_MS;
    const calls = s.chain.calls();
    expect(await cancelLink(id, OWNER, s.deps)).toMatchObject({ status: 200, body: { link: { status: "expired", pending: true } } });
    expect(s.chain.calls()).toBe(calls);
  });

  it("is only for the owner", async () => {
    const s = setup();
    const id = await created(s);
    for (const [link, user] of [[id, PAYER], ["abc", OWNER], [draft().id, OWNER]]) {
      expect(await cancelLink(link, user, s.deps)).toEqual(fail(404, "not-found"));
    }
    expect((await s.store.get(id))?.record.status).toBe("open");
  });
});

describe("switched off", () => {
  it.each(["variable", "key"])("by %s: no creating, reading or trying; listing and cancelling still work", async (how) => {
    const s = setup();
    const id = await created(s);
    if (how === "key") s.store.setDisabled(true);
    else s.deps.envDisabled = true;
    const off = fail(503, "disabled");
    expect(await createLink(draft(), OWNER, s.deps)).toEqual(off);
    expect(await readLink(id, s.deps)).toEqual(off);
    expect(await attempt(s, id)).toEqual(off);
    expect((await listLinks(OWNER, s.deps)).status).toBe(200);
    expect((await cancelLink(id, OWNER, s.deps)).status).toBe(200);
  });
});

describe("events", () => {
  /** What was logged since the last call; the last part is whether it was timed. */
  const since = (s: Setup) => {
    const calls = s.deps.log.mock.calls.splice(0);
    return calls.map(([event, { ms, ...fields } = {}]) => [event, fields, ms !== undefined && ms >= 0]);
  };
  const line = (id: string, event: string, fields = {}, timed = false) => [event, { link: id.slice(0, 6), ...fields }, timed];

  it("created: once, not when the phone repeats it", async () => {
    const s = setup();
    const body = draft();
    for (let i = 0; i < 2; i++) await createLink(body, OWNER, s.deps);
    expect(since(s)).toEqual([line(body.id, "created", {}, true)]);
  });

  it("opened: only the read that opens the page", async () => {
    const s = setup();
    const id = await created(s);
    since(s);
    await readLink(id, s.deps, true);
    await readLink(id, s.deps);
    await listLinks(OWNER, s.deps);
    await previewLink(id, s.deps);
    await readLink(draft().id, s.deps, true);
    expect(since(s)).toEqual([line(id, "opened", {}, true)]);
  });

  it("expired_seen: when someone opens an expired link, not on each check", async () => {
    const s = setup();
    const id = await created(s);
    since(s);
    now += LINK_TTL_MS;
    await readLink(id, s.deps, true);
    await readLink(id, s.deps);
    await verifyLink(id, null, s.deps);
    expect(since(s)).toEqual([line(id, "opened", {}, true), line(id, "expired_seen")]);
  });

  it("attempt: once per wallet while it lasts; completed: once, with the seconds in between", async () => {
    const s = setup();
    const id = await created(s);
    since(s);
    for (let i = 0; i < 2; i++) await attempt(s, id);
    expect(since(s)).toEqual([line(id, "attempt", {}, true)]);
    now += 7_000;
    s.chain.pay(id, ANA);
    now += 60_000;
    await verifyLink(id, null, s.deps);
    now += 5_000;
    await verifyLink(id, { hash: HASH }, s.deps);
    expect(since(s)).toEqual([line(id, "completed", { seconds: 7 }, true)]);
  });

  it.each([1, 2])("completed: by hash, with the seconds only if one wallet tried (%i)", async (wallets) => {
    const s = setup();
    const id = await created(s);
    await attempt(s, id);
    if (wallets === 2) await attempt(s, id, "did:privy:bea", BEA);
    since(s);
    now += 4_000;
    s.chain.pay(id, ANA);
    await verifyLink(id, { hash: HASH }, s.deps);
    expect(since(s)).toEqual([line(id, "completed", wallets === 1 ? { seconds: 4 } : {}, true)]);
  });

  it("completed: not from a request that found it already written", async () => {
    const s = setup();
    const id = await created(s);
    await attempt(s, id);
    s.chain.pay(id, ANA);
    since(s);
    const { complete } = s.store;
    s.store.complete = async (...args) => {
      await complete(...args);
      return complete(...args);
    };
    expect(await verifyLink(id, null, s.deps)).toMatchObject({ body: { link: { status: "completed" } } });
    expect(since(s)).toEqual([]);
  });

  it("dropped: once, and trying again is a new attempt", async () => {
    const s = setup();
    const id = await created(s);
    await attempt(s, id);
    since(s);
    now += 700_000;
    await attempt(s, id);
    expect(since(s)).toEqual([line(id, "dropped", {}, true), line(id, "attempt", {}, true)]);
    now += 700_000;
    for (let i = 0; i < 2; i++, now += 5_000) await verifyLink(id, null, s.deps);
    expect(since(s)).toEqual([line(id, "dropped", {}, true)]);
  });

  it("cancelled: once, and never for a link that ended another way", async () => {
    const s = setup();
    const [id, expired] = [await created(s), await created(s)];
    since(s);
    for (let i = 0; i < 2; i++) await cancelLink(id, OWNER, s.deps);
    expect(since(s)).toEqual([line(id, "cancelled", {}, true)]);
    now += LINK_TTL_MS;
    await cancelLink(expired, OWNER, s.deps);
    expect(since(s)).toEqual([]);
  });

  it("limited: says which limit of the store", async () => {
    const limitedBy = async (limits: { open: number; daily: number }) => {
      const s = setup({ limits: { ...LIMITS, ...limits } });
      await created(s);
      since(s);
      await createLink(draft(), OWNER, s.deps);
      return since(s);
    };
    expect(await limitedBy({ open: 1, daily: 9 })).toEqual([["limited", { limit: "open" }, false]]);
    expect(await limitedBy({ open: 9, daily: 1 })).toEqual([["limited", { limit: "daily" }, false]]);

    const s = setup();
    const id = await created(s);
    for (let i = 0; i < 20; i++) await s.store.addAttempt(id, { wallet: wallet((0x10 + i).toString(16)), fromBlock: 1n });
    since(s);
    await attempt(s, id);
    expect(since(s)).toEqual([line(id, "limited", { limit: "pending" })]);
  });

  it("chain_error: says what was being asked, and how long it took", async () => {
    const s = setup();
    const id = await created(s);
    await attempt(s, id);
    since(s);
    s.chain.fail();
    await verifyLink(id, { hash: HASH }, s.deps);
    await attempt(s, id, "did:privy:bea", BEA);
    const error = (op: string) => line(id, "chain_error", { op, error: "Error" }, true);
    expect(since(s)).toEqual([error("hash"), error("resolve"), error("head")]);
  });
});

describe("failures and logs", () => {
  it("answers 503 without detail when the store or the wallet check fails", async () => {
    const s = setup();
    const id = await created(s);
    s.deps.ownsWallet.mockRejectedValue(new Error(`privy ${OWNER}`));
    expect(await createLink(draft(), OWNER, s.deps)).toEqual(fail(503, "unavailable"));
    s.store.get = async () => Promise.reject(new Error(`redis ${id}`));
    s.store.list = s.store.get as never;
    for (const result of [readLink(id, s.deps), listLinks(OWNER, s.deps), attempt(s, id), verifyLink(id, null, s.deps), cancelLink(id, OWNER, s.deps)]) {
      expect(await result).toEqual(fail(503, "unavailable"));
    }
    expect(console.error).toHaveBeenCalledTimes(6);
    for (const secret of [OWNER, id, "redis ", "privy "]) expect(logged()).not.toContain(secret);
  });

  it("are safe to repeat when Redis did the work but its answer was lost", async () => {
    const s = setup({ limits: { ...LIMITS, open: 1 } });
    const loseAnswer = (method: "create" | "addAttempt" | "complete") => {
      const run = s.store[method] as (...args: unknown[]) => Promise<unknown>;
      vi.spyOn(s.store, method).mockImplementationOnce(async (...args: unknown[]) => {
        await run(...args);
        throw new DeadlineError();
      });
    };
    const body = draft();
    loseAnswer("create");
    expect(await createLink(body, OWNER, s.deps)).toEqual(fail(503, "unavailable"));
    expect((await createLink(body, OWNER, s.deps)).status).toBe(200);

    loseAnswer("addAttempt");
    expect(await attempt(s, body.id)).toEqual(fail(503, "unavailable"));
    now += 1_000;
    expect(await attempt(s, body.id)).toEqual({ status: 200, body: { validBefore: seconds() + 300, fromBlock: "1000" } });
    expect((await s.store.get(body.id))?.attempts).toHaveLength(1);

    s.chain.pay(body.id, ANA);
    loseAnswer("complete");
    for (let i = 0; i < 2; i++) {
      expect(await verifyLink(body.id, { hash: HASH }, s.deps)).toMatchObject({ status: 200, body: { link: { status: "completed", completedAt: now } } });
    }
  });

  it("never log a name, address, user or full id", async () => {
    const s = setup();
    const id = await created(s, { name: "Zacarías" });
    await attempt(s, id);
    s.chain.fail();
    await attempt(s, id);
    await verifyLink(id, { hash: HASH }, s.deps);
    await cancelLink(id, OWNER, s.deps);
    alter(s, { units: 30_000_000n });
    await readLink(id, s.deps);
    const text = logged();
    expect(text).toContain(id.slice(0, 6));
    expect(text).not.toContain(id.slice(0, 7));
    for (const secret of ["Zacarías", OWNER, PAYER, ANA, MARIO, HASH, "rpc.example"]) expect(text.toLowerCase()).not.toContain(secret.toLowerCase());
  });
});
