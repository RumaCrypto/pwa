import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Address, Hex } from "viem";
import type { LinkChain } from "./chain";
import { checkLink, sentFromHere, unresolvedSend, type CheckDeps } from "./check-link";
import { LinkApiError } from "./client";
import { pendingSendKey, readPendingSend, savePendingSend, saveSent, type PendingSend } from "./pending-send";
import type { PublicLink } from "./rules";
import { settlePendingSend } from "./send-link";

vi.mock("./send-link", async (original) => ({
  ...(await original<typeof import("./send-link")>()),
  settlePendingSend: vi.fn(),
  isSending: vi.fn(() => false),
}));
const { isSending } = await import("./send-link");
const settle = vi.mocked(settlePendingSend);

const ID = "WeAf6ZoWeAf6ZoWeAf6Zo1";
const MARIO = "0x1111111111111111111111111111111111111111" as Address;
const ANA = "0x2222222222222222222222222222222222222222" as Address;
const EVE = "0x3333333333333333333333333333333333333333" as Address;
const HASH: Hex = `0x${"ab".repeat(32)}`;
const send: PendingSend = { id: ID, wallet: ANA, address: MARIO, units: "20000000", name: "Mario", fromBlock: "9", validBefore: 2_600 };
const link = (over: object = {}) =>
  ({ status: "open", name: "Mario", units: "20000000", address: MARIO, salt: "0x", expiresAt: 9, pending: false, serverNow: 5, ...over }) as PublicLink;

const check = (wallet: Address | null, deps: CheckDeps, verify = true) => checkLink(ID, wallet, deps, { verify });

function memory() {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

function setup(saved: PendingSend | null = null) {
  const storage = memory();
  if (saved) savePendingSend(storage, saved.wallet, ID, saved);
  const deps = {
    api: { read: vi.fn<CheckDeps["api"]["read"]>(async () => link()), verify: vi.fn<CheckDeps["api"]["verify"]>(async () => link()) },
    chain: {} as LinkChain,
    storage: storage as CheckDeps["storage"],
  };
  return { deps, storage };
}

beforeEach(() => {
  settle.mockReset();
  vi.mocked(isSending).mockReturnValue(false);
});

describe("without a saved send", () => {
  it("reads the link and never asks Base", async () => {
    const { deps } = setup();
    expect(await check(ANA, deps)).toEqual({ kind: "read", link: link(), notSent: false });
    expect(deps.api.verify).not.toHaveBeenCalled();
    expect(settle).not.toHaveBeenCalled();
  });

  it("asks the server to check a transfer on its way", async () => {
    const { deps } = setup();
    deps.api.read.mockResolvedValue(link({ pending: true }));
    const done = { status: "completed", name: "Mario", units: "20000000", completedAt: 7, serverNow: 8 } as const;
    deps.api.verify.mockResolvedValue(done);
    expect(await check(ANA, deps)).toMatchObject({ kind: "read", link: done });
  });

  it("doesn't wait for Base when only reading", async () => {
    const { deps } = setup();
    deps.api.read.mockResolvedValue(link({ pending: true }));
    expect(await check(ANA, deps, false)).toMatchObject({ kind: "read", link: link({ pending: true }) });
    expect(deps.api.verify).not.toHaveBeenCalled();
  });

  it.each(["network", "rate-limited"])("keeps what it read when that check fails: %s", async (code) => {
    const { deps } = setup();
    deps.api.read.mockResolvedValue(link({ pending: true }));
    deps.api.verify.mockRejectedValue(new LinkApiError(code));
    expect(await check(ANA, deps)).toMatchObject({ kind: "read", link: link({ pending: true }) });
  });

  it("believes that check when it finds altered data", async () => {
    const { deps } = setup();
    deps.api.read.mockResolvedValue(link({ pending: true }));
    deps.api.verify.mockRejectedValue(new LinkApiError("tampered"));
    expect(await check(ANA, deps)).toEqual({ kind: "failed", code: "tampered", notSent: false });
  });

  it.each([[new LinkApiError("not-found"), "not-found"], [new Error("odd"), "unavailable"]])("reports %s", async (error, code) => {
    const { deps } = setup();
    deps.api.read.mockRejectedValue(error);
    expect(await check(ANA, deps)).toEqual({ kind: "failed", code, notSent: false });
  });

  it("works when storage is blocked", async () => {
    const { deps } = setup();
    expect((await check(ANA, { ...deps, storage: null })).kind).toBe("read");
    const blocked = { ...memory(), getItem: () => { throw new Error("blocked"); } } as unknown as Storage;
    expect((await check(ANA, { ...deps, storage: blocked })).kind).toBe("read");
  });

  it("confirms a send that runs in this tab before it is saved", async () => {
    const { deps } = setup();
    vi.mocked(isSending).mockReturnValue(true);
    expect(await check(ANA, deps)).toEqual({ kind: "confirming", send: null });
    expect(deps.api.read).not.toHaveBeenCalled();
  });
});

describe("with a saved send", () => {
  it("is paid when Base says so, without the server", async () => {
    const { deps, storage } = setup(send);
    settle.mockResolvedValue({ kind: "paid", txHash: HASH, paidAt: 2_002 });
    expect(await check(ANA, deps)).toEqual({ kind: "paid", send, txHash: HASH, paidAt: 2_002 });
    expect(deps.api.read).not.toHaveBeenCalled();
    // The caller records it first, then clears it.
    expect(readPendingSend(storage, ANA, ID)).not.toBeNull();
  });

  it.each([
    ["Base says it can still arrive", () => settle.mockResolvedValue({ kind: "pending" })],
    ["Base can't be read", () => settle.mockRejectedValue(new Error("network"))],
  ])("keeps confirming when %s", async (_, given) => {
    const { deps, storage } = setup(send);
    given();
    expect(await check(ANA, deps)).toEqual({ kind: "confirming", send });
    expect(deps.api.read).not.toHaveBeenCalled();
    expect(readPendingSend(storage, ANA, ID)).toEqual(send);
  });

  it("forgets a dead one and reads the link again", async () => {
    const { deps, storage } = setup(send);
    settle.mockResolvedValue({ kind: "dead" });
    expect(await check(ANA, deps)).toEqual({ kind: "read", link: link(), notSent: true });
    expect(readPendingSend(storage, ANA, ID)).toBeNull();
  });

  it("says it wasn't sent even if the link can't be read", async () => {
    const { deps } = setup(send);
    settle.mockResolvedValue({ kind: "dead" });
    deps.api.read.mockRejectedValue(new LinkApiError("network"));
    expect(await check(ANA, deps)).toEqual({ kind: "failed", code: "network", notSent: true });
  });

  it("doesn't forget a newer send another tab saved meanwhile", async () => {
    const { deps, storage } = setup(send);
    const newer = { ...send, validBefore: 9_999 };
    settle.mockImplementation(async () => {
      savePendingSend(storage, ANA, ID, newer);
      return { kind: "dead" };
    });
    expect(await check(ANA, deps)).toEqual({ kind: "confirming", send: newer });
    expect(readPendingSend(storage, ANA, ID)).toEqual(newer);
  });

  it("is not shown to another account", async () => {
    const { deps } = setup(send);
    expect((await check(EVE, deps)).kind).toBe("read");
    expect(settle).not.toHaveBeenCalled();
  });

  it("is confirmed at once in the tab that runs it", () => {
    const { deps } = setup(send);
    expect(unresolvedSend(ID, ANA, deps.storage)).toEqual(send);
    vi.mocked(isSending).mockReturnValue(true);
    expect(unresolvedSend(ID, EVE, deps.storage)).toBe("running");
  });

  it("is found without a session, so nobody is told the money didn't move", async () => {
    const { deps, storage } = setup(send);
    settle.mockRejectedValue(new Error("network"));
    storage.setItem(pendingSendKey(EVE, "other"), "{}");
    expect(await check(null, deps)).toEqual({ kind: "confirming", send });
  });
});

describe("a send in progress that vanished without a result", () => {
  const lost = (deps: CheckDeps) => checkLink(ID, ANA, deps, { verify: true, known: "running" });
  const network = (used: boolean | Error) => ({
    head: async () => ({ number: 50n, timestamp: 2_000 }),
    authorizationUsed: vi.fn(async () => {
      if (used instanceof Error) throw used;
      return used;
    }),
  }) as unknown as LinkChain;

  it("confirms while Base can't answer, whatever the server says", async () => {
    const { deps } = setup();
    expect(await lost({ ...deps, chain: network(new Error("offline")) })).toEqual({ kind: "confirming", send: null });
    expect(deps.api.read).not.toHaveBeenCalled();
  });

  it("wasn't sent when Base says its authorization is unused", async () => {
    const { deps } = setup();
    expect(await lost({ ...deps, chain: network(false) })).toEqual({ kind: "read", link: link(), notSent: true });
  });

  it("is paid when it was used, with the link's own data", async () => {
    const { deps } = setup();
    settle.mockResolvedValue({ kind: "paid", txHash: HASH, paidAt: 2_002 });
    expect(await lost({ ...deps, chain: network(true) })).toMatchObject({ kind: "paid", txHash: HASH, send: { wallet: ANA, address: MARIO, units: "20000000" } });
  });

  it("confirms when it was used and the link can't be read or isn't completed", async () => {
    const { deps } = setup();
    deps.api.read.mockRejectedValueOnce(new LinkApiError("network"));
    expect((await lost({ ...deps, chain: network(true) })).kind).toBe("confirming");
    deps.api.read.mockResolvedValue({ status: "cancelled", name: "Mario", units: "1", pending: false, serverNow: 5 });
    expect((await lost({ ...deps, chain: network(true) })).kind).toBe("confirming");
  });

  it("shows it completed when it was used and the server knows", async () => {
    const { deps } = setup();
    deps.api.read.mockResolvedValue({ status: "completed", name: "Mario", units: "20000000", completedAt: 7, serverNow: 8 });
    expect(await lost({ ...deps, chain: network(true) })).toMatchObject({ kind: "read", notSent: false, link: { status: "completed" } });
  });
});

describe("sentFromHere", () => {
  it("is when this wallet completed it; without a session, any wallet", () => {
    const { storage } = setup();
    expect(sentFromHere(ID, ANA, storage)).toBeNull();
    saveSent(storage, ANA, ID, 2_002);
    expect([ANA, null, EVE].map((wallet) => sentFromHere(ID, wallet, storage))).toEqual([2_002, 2_002, null]);
    expect(sentFromHere("other", null, storage)).toBeNull();
    // A finished send isn't a pending one.
    expect(unresolvedSend(ID, null, storage)).toBeNull();
  });

  it("is unknown when storage can't be read", () => {
    const blocked = { ...memory(), getItem: () => { throw new Error("blocked"); } };
    expect(sentFromHere(ID, ANA, blocked)).toBe("unknown");
    expect(sentFromHere(ID, ANA, null)).toBe("unknown");
  });
});
