import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Address, Hex } from "viem";
import { createLinkApi, draftLink, linkUrl, openingRead, LinkApiError } from "./client";
import { linkIdFor, matchesLinkId } from "./fingerprint";

const MARIO = "0x1111111111111111111111111111111111111111" as Address;
const OTHER = "0x2222222222222222222222222222222222222222" as Address;
const SALT = `0x${"ab".repeat(32)}` as Hex;

const draft = draftLink({ address: MARIO, units: 20_050_000n, name: "José", salt: SALT });
const open = {
  status: "open", name: "José", units: "20050000", address: MARIO, salt: SALT,
  expiresAt: 2_000, pending: false, serverNow: 1_000,
} as const;
const own = { ...open, id: draft.id, createdAt: 500 };

const answers = (status: number, body: unknown) =>
  vi.fn<typeof fetch>(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));
const api = (fetcher: typeof fetch, token: string | null = "token") => createLinkApi(async () => token, fetcher);
const codeOf = (run: Promise<unknown>) =>
  run.then(() => "resolved", (error: unknown) => (error instanceof LinkApiError ? error.code : error));
const sent = (fetcher: ReturnType<typeof answers>) => {
  const [url, init] = fetcher.mock.calls[0];
  return { url, method: init?.method ?? "GET", headers: init?.headers as Record<string, string>, body: init?.body ? JSON.parse(init.body as string) : undefined };
};

describe("draftLink", () => {
  it("computes the id from the data", () => {
    expect(draft.fields).toEqual({ address: MARIO, units: 20_050_000n, name: "José", salt: SALT });
    expect(matchesLinkId(draft.id, draft.fields)).toBe(true);
  });

  it("cleans the name the way the server does", () => {
    const messy = draftLink({ address: MARIO, units: 20_050_000n, name: "  Jose\u0301 ", salt: SALT });
    expect(messy).toEqual(draft);
  });

  it("covers the note, cleaned", () => {
    const noted = draftLink({ address: MARIO, units: 1_000_000n, name: "Ana", note: "  Cena ", salt: SALT });
    expect(noted.fields.note).toBe("Cena");
    expect(matchesLinkId(noted.id, noted.fields)).toBe(true);
    expect(() => draftLink({ address: MARIO, units: 1_000_000n, name: "Ana", note: "x.com" })).toThrow("note-not-allowed");
  });

  it("makes a new salt each time", () => {
    const input = { address: MARIO, units: 1_000_000n, name: "Ana" };
    expect(draftLink(input).id).not.toBe(draftLink(input).id);
  });

  it("refuses a name the server would refuse", () => {
    expect(() => draftLink({ address: MARIO, units: 1_000_000n, name: "Soporte Ruma" })).toThrow(LinkApiError);
  });
});

describe("create", () => {
  it("sends the draft with the session", async () => {
    const fetcher = answers(201, { link: own });
    await api(fetcher).create(draft, "es");
    expect(sent(fetcher)).toEqual({
      url: "/api/links",
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer token" },
      body: { id: draft.id, units: "20050000", name: "José", address: MARIO, salt: SALT, language: "es" },
    });
  });

  it("never takes the id from the answer", async () => {
    const answer = await api(answers(201, { link: { ...own, id: "Uiz76cR6EAYKjFxn1L2UM4" } })).create(draft, "es");
    expect(answer).toBeUndefined();
    expect(linkUrl("https://ruma.example", draft.id)).toBe(`https://ruma.example/p/${draft.id}`);
  });
});

describe("read", () => {
  it("returns a link whose data matches its id, without a session", async () => {
    const fetcher = answers(200, { link: open });
    expect(await api(fetcher).read(draft.id)).toEqual(open);
    expect(sent(fetcher)).toMatchObject({ url: `/api/links/${draft.id}`, method: "GET", headers: {} });
  });

  it.each([
    ["address", { address: OTHER }],
    ["amount", { units: "500000000" }],
    ["name", { name: "Ana" }],
    ["salt", { salt: `0x${"cd".repeat(32)}` }],
    ["unreadable amount", { units: "abc" }],
    ["missing address", { address: undefined }],
  ])("refuses an open link with another %s", async (_, change) => {
    expect(await codeOf(api(answers(200, { link: { ...open, ...change } })).read(draft.id))).toBe("tampered");
  });

  it("refuses a real link served under another id", async () => {
    const other = linkIdFor({ ...draft.fields, address: OTHER });
    expect(await codeOf(api(answers(200, { link: open })).read(other))).toBe("tampered");
  });

  it("has nothing to check once the link is not open", async () => {
    const cancelled = { status: "cancelled", name: "José", units: "20050000", pending: false, serverNow: 1 };
    expect(await api(answers(200, { link: cancelled })).read(draft.id)).toEqual(cancelled);
  });

  it("keeps the id inside its part of the path", async () => {
    const fetcher = answers(404, { error: "not-found" });
    expect(await codeOf(api(fetcher).read("../x?y"))).toBe("not-found");
    expect(sent(fetcher).url).toBe("/api/links/..%2Fx%3Fy");
  });
});

describe("openingRead", () => {
  it("marks the first read that works since the page loaded, and no other", async () => {
    const read = vi.fn<ReturnType<typeof api>["read"]>(async () => open);
    read.mockRejectedValueOnce(new LinkApiError("network"));
    const first = openingRead(read);
    await expect(first("a")).rejects.toThrow("network");
    expect(await first("a")).toEqual(open);
    await first("a");
    // Signing in mounts the page again.
    await openingRead(read)("a");
    await first("b");
    expect(read.mock.calls).toEqual([["a", true], ["a", true], ["a", false], ["a", false], ["b", true]]);
  });

  it("counts two reads at once as one", async () => {
    const read = vi.fn<ReturnType<typeof api>["read"]>(async () => open);
    const first = openingRead(read);
    await Promise.all([first("c"), first("c")]);
    expect(read.mock.calls).toEqual([["c", true], ["c", false]]);
  });

  it("travels in the query", async () => {
    const fetcher = answers(200, { link: open });
    await api(fetcher).read(draft.id, true);
    expect(sent(fetcher).url).toBe(`/api/links/${draft.id}?opening=1`);
  });
});

describe("list", () => {
  it("leaves out altered links and keeps the rest", async () => {
    const blocked = { status: "blocked", serverNow: 1, id: "Uiz76cR6EAYKjFxn1L2UM4", createdAt: 1 };
    const links = [{ ...own, address: OTHER }, own, blocked];
    expect(await api(answers(200, { links })).list()).toEqual([own, blocked]);
  });
});

describe("attempt, verify and cancel", () => {
  it("reads the block of an attempt as a bigint", async () => {
    const fetcher = answers(200, { validBefore: 1_700_000_000, fromBlock: "9007199254740993" });
    expect(await api(fetcher).attempt(draft.id, OTHER)).toEqual({ validBefore: 1_700_000_000, fromBlock: 9_007_199_254_740_993n });
    expect(sent(fetcher)).toMatchObject({ url: `/api/links/${draft.id}/attempt`, method: "POST", body: { wallet: OTHER } });
  });

  it("does not accept an attempt it can't read", async () => {
    expect(await codeOf(api(answers(200, { validBefore: "soon", fromBlock: "1" })).attempt(draft.id, OTHER))).toBe("unavailable");
    expect(await codeOf(api(answers(200, { validBefore: 1, fromBlock: "x" })).attempt(draft.id, OTHER))).toBe("unavailable");
  });

  it("verifies with the hash when there is one", async () => {
    const fetcher = answers(200, { link: open });
    await api(fetcher).verify(draft.id, SALT);
    expect(sent(fetcher)).toMatchObject({ url: `/api/links/${draft.id}/verify`, method: "POST", body: { hash: SALT } });
    const bare = answers(200, { link: open });
    await api(bare).verify(draft.id);
    expect(sent(bare).body).toEqual({});
  });

  it("checks the data after verify and cancel too", async () => {
    const changed = { link: { ...open, address: OTHER } };
    expect(await codeOf(api(answers(200, changed)).verify(draft.id))).toBe("tampered");
    expect(await codeOf(api(answers(200, changed)).cancel(draft.id))).toBe("tampered");
  });
});

describe("failures", () => {
  it.each([
    [429, { error: "rate-limited" }, "rate-limited"],
    [429, "slow down", "rate-limited"],
    [401, "Sign in required", "signed-out"],
    [409, { error: "open-limit" }, "open-limit"],
    [503, { error: "disabled" }, "disabled"],
    [502, "<html>Bad gateway</html>", "unavailable"],
    [500, { error: 5 }, "unavailable"],
    [200, "<html>", "unavailable"],
    [200, {}, "unavailable"],
    [200, "null", "unavailable"],
  ])("reads a %i with %j as %s", async (status, body, code) => {
    expect(await codeOf(api(answers(status, body)).list())).toBe(code);
  });

  it("says network when there was no answer", async () => {
    const offline = vi.fn<typeof fetch>(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(await codeOf(api(offline).read(draft.id))).toBe("network");
    expect(await codeOf(api(offline).create(draft, "es"))).toBe("network");
  });

  it("says network when the session could not be read", async () => {
    const run = createLinkApi(async () => Promise.reject(new Error("offline")), answers(200, { links: [] })).list();
    expect(await codeOf(run)).toBe("network");
  });
});

describe("deadlines", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const never = () => new Promise<never>(() => {});
  const stalled = () => vi.fn<typeof fetch>(never);

  /** The code after `ms`, or "waiting". */
  const codeAfter = async (ms: number, run: Promise<unknown>) => {
    let code: unknown = "waiting";
    void codeOf(run).then((result) => (code = result));
    await vi.advanceTimersByTimeAsync(ms);
    return code;
  };

  it("gives up on a session that never arrives, and sends nothing if it comes late", async () => {
    let arrive = (_token: string) => {};
    const fetcher = stalled();
    const run = createLinkApi(() => new Promise((resolve) => (arrive = resolve)), fetcher).create(draft, "es");
    expect(await codeAfter(10_000, run)).toBe("network");
    arrive("token");
    await vi.advanceTimersByTimeAsync(0);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    ["create", 10_000, (it: ReturnType<typeof api>) => it.create(draft, "es")],
    ["list", 10_000, (it: ReturnType<typeof api>) => it.list()],
    ["read", 10_000, (it: ReturnType<typeof api>) => it.read(draft.id)],
    ["attempt", 30_000, (it: ReturnType<typeof api>) => it.attempt(draft.id, OTHER)],
    ["verify", 30_000, (it: ReturnType<typeof api>) => it.verify(draft.id)],
    ["cancel", 30_000, (it: ReturnType<typeof api>) => it.cancel(draft.id)],
  ] as const)("ends %s after %i ms and aborts it", async (_, ms, run) => {
    const fetcher = stalled();
    const result = run(api(fetcher));
    expect(await codeAfter(ms - 1, result)).toBe("waiting");
    const signal = fetcher.mock.calls[0][1]?.signal;
    expect(signal?.aborted).toBe(false);
    expect(await codeAfter(1, result)).toBe("network");
    expect(signal?.aborted).toBe(true);
  });

  it.each([200, 503])("covers a %i whose body never ends", async (status) => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(new ReadableStream(), { status }));
    expect(await codeAfter(10_000, api(fetcher).list())).toBe("network");
  });

  it("leaves no timer behind", async () => {
    await api(answers(200, { links: [] })).list();
    expect(vi.getTimerCount()).toBe(0);
  });
});
