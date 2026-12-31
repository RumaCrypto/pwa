import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Address, Hex } from "viem";
import { NotEnoughUsdcForGas, SponsorshipRefused } from "../gas/pimlico/sender";
import type { LinkChain } from "./chain";
import { LinkApiError } from "./client";
import type { OwnLink } from "./handler";
import { createLinkSession, noticeOf, type SessionDeps } from "./link-session";
import { readPendingSend, savePendingSend, type PendingSend } from "./pending-send";
import type { PublicLink } from "./rules";
import type { OpenLink } from "./screen-state";
import { LinkSendError, settlePendingSend } from "./send-link";

vi.mock("./send-link", async (original) => ({
  ...(await original<typeof import("./send-link")>()),
  settlePendingSend: vi.fn(),
}));
const settle = vi.mocked(settlePendingSend);

const ID = "WeAf6ZoWeAf6ZoWeAf6Zo1";
const MARIO = "0x1111111111111111111111111111111111111111" as Address;
const ANA = "0x2222222222222222222222222222222222222222" as Address;
const HASH: Hex = `0x${"ab".repeat(32)}`;
const NOW = 1_800_000_000_000;

const open: OpenLink = { status: "open", name: "Mario", units: "20050000", address: MARIO, salt: "0x", expiresAt: NOW + 1e6, pending: false, serverNow: NOW + 500 };
const completed: PublicLink = { status: "completed", name: "Mario", units: "20050000", completedAt: NOW, serverNow: NOW };
const saved: PendingSend = { id: ID, wallet: ANA, address: MARIO, units: "20050000", name: "Mario", fromBlock: "9", validBefore: 2_600, networkCost: "paid:900" };
const PAID = { kind: "paid", txHash: HASH, paidAt: 2_002 } as const;
const done = { txHash: HASH, wallet: ANA, address: MARIO, units: 20_050_000n, name: "Mario", paidAt: 2_002 };

function setup({ pending, ...over }: { wallet?: Address | null; signedIn?: boolean; pending?: PendingSend } = {}) {
  const data = new Map<string, string>();
  const storage = {
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
  if (pending) savePendingSend(storage, ANA, ID, pending);
  let hidden = false;
  let changed = () => {};
  const deps = {
    id: ID,
    wallet: ANA as Address | null,
    signedIn: true,
    api: {
      read: vi.fn(async (): Promise<PublicLink> => open),
      verify: vi.fn(async (_id: string, _hash?: Hex): Promise<PublicLink> => open),
      list: vi.fn(async (): Promise<OwnLink[]> => []),
      cancel: vi.fn(async (): Promise<PublicLink> => ({ status: "cancelled", name: "Mario", units: "20050000", pending: false, serverNow: NOW })),
    },
    chain: {} as LinkChain,
    storage,
    send: vi.fn<SessionDeps["send"]>(async () => ({ ...PAID, networkCost: "free" })),
    record: vi.fn<SessionDeps["record"]>(),
    page: {
      hidden: () => hidden,
      onChange: (run: () => void) => {
        changed = run;
        return () => (changed = () => {});
      },
    },
    ...over,
  };
  const session = createLinkSession(deps);
  const show = (visible: boolean) => {
    hidden = !visible;
    changed();
  };
  return { session, deps, show, state: session.getState, saved: () => readPendingSend(storage, ANA, ID), save: (s: PendingSend) => savePendingSend(storage, ANA, ID, s) };
}

const settled = () => vi.advanceTimersByTimeAsync(0);
const after = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1_000);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  settle.mockReset();
});
afterEach(() => void vi.useRealTimers());

describe("opening", () => {
  it("reads the link and the server's clock", async () => {
    const { session, state, deps } = setup();
    session.start();
    await settled();
    expect(state()).toMatchObject({ link: open, error: null, clockOffset: 500, sending: null, own: false });
    await after(120);
    expect(deps.api.read).toHaveBeenCalledTimes(1);
  });

  it("retries by hand after a failure", async () => {
    const { session, state, deps } = setup();
    deps.api.read.mockRejectedValueOnce(new LinkApiError("network"));
    session.start();
    await settled();
    expect(state()).toMatchObject({ link: null, error: "network" });
    session.retry();
    expect(state()).toMatchObject({ link: null, error: null });
    await settled();
    expect(state().link).toEqual(open);
  });

  it("checks a pending link at once, then after 3, 5 and 10 s, and stops when it completes", async () => {
    const { session, state, deps } = setup();
    deps.api.read.mockResolvedValue({ ...open, pending: true });
    deps.api.verify.mockResolvedValue({ ...open, pending: true });
    session.start();
    await settled();
    expect(deps.api.verify).toHaveBeenCalledTimes(1);
    await after(3);
    expect(deps.api.verify).toHaveBeenCalledTimes(2);
    await after(4.9);
    expect(deps.api.verify).toHaveBeenCalledTimes(2);
    await after(0.1);
    expect(deps.api.verify).toHaveBeenCalledTimes(3);
    deps.api.verify.mockResolvedValue(completed);
    await after(10);
    expect(state().link).toEqual(completed);
    await after(300);
    expect(deps.api.verify).toHaveBeenCalledTimes(4);
  });

  it("rests while the page is hidden and checks on return", async () => {
    const { session, deps, show } = setup();
    deps.api.read.mockResolvedValue({ ...open, pending: true });
    session.start();
    await settled();
    show(false);
    const before = deps.api.read.mock.calls.length;
    await after(600);
    expect(deps.api.read).toHaveBeenCalledTimes(before);
    show(true);
    await settled();
    expect(deps.api.read.mock.calls.length).toBeGreaterThan(before);
  });

  it("doesn't schedule a check that ends while hidden", async () => {
    const { session, deps, show } = setup();
    deps.api.read.mockResolvedValue({ ...open, pending: true });
    session.start();
    show(false);
    await after(600);
    expect(deps.api.read).toHaveBeenCalledTimes(1);
  });
});

describe("opening a link someone else may have just completed", () => {
  const pending: OpenLink = { ...open, pending: true };
  const opening = async (over: Parameters<typeof setup>[0] = {}) => {
    const all = setup(over);
    all.deps.api.read.mockResolvedValue(pending);
    let answer = (_: PublicLink) => {};
    all.deps.api.verify.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    all.session.start();
    await settled();
    return { ...all, answer: (link: PublicLink) => (answer(link), settled()) };
  };

  it("asks Base at once and can't send until it answers", async () => {
    const { session, state, deps, answer } = await opening();
    expect(deps.api.verify).toHaveBeenCalledTimes(1);
    expect(state()).toMatchObject({ link: pending, checking: true });
    session.send(pending);
    expect(deps.send).not.toHaveBeenCalled();
    await answer(completed);
    expect(state()).toMatchObject({ link: completed, checking: false });
  });

  it("can send once the answer is still open", async () => {
    const { session, state, deps, answer } = await opening();
    await answer(pending);
    expect(state().checking).toBe(false);
    session.send(pending);
    expect(deps.send).toHaveBeenCalledTimes(1);
  });

  it("can send after 5 seconds without an answer", async () => {
    const { state } = await opening();
    await after(4.9);
    expect(state().checking).toBe(true);
    await after(0.1);
    expect(state().checking).toBe(false);
  });

  it("can send when the check fails", async () => {
    const { session, state, deps } = setup();
    deps.api.read.mockResolvedValue(pending);
    deps.api.verify.mockRejectedValue(new LinkApiError("rate-limited"));
    session.start();
    await settled();
    expect(state()).toMatchObject({ link: pending, checking: false });
  });

  it("waits once per visit: coming back to the page doesn't lock it again", async () => {
    const { state, show, answer } = await opening();
    await answer(pending);
    show(false);
    show(true);
    await settled();
    expect(state().checking).toBe(false);
  });

  it("waits when it was opened in the background, until it is seen", async () => {
    const all = setup();
    all.deps.api.read.mockResolvedValue(pending);
    all.show(false);
    all.session.start();
    await after(60);
    expect(all.state().checking).toBe(true);
    expect(all.deps.api.verify).not.toHaveBeenCalled();
    all.show(true);
    await settled();
    expect(all.deps.api.verify).toHaveBeenCalledTimes(1);
    expect(all.state().checking).toBe(false);
  });

  it.each([["the owner", { wallet: MARIO }], ["a guest", { wallet: null, signedIn: false }]])("isn't for %s", async (_, over) => {
    const { state, deps } = await opening(over);
    expect(state().checking).toBe(false);
    expect(deps.api.verify).not.toHaveBeenCalled();
  });

  it("isn't for the attempt this person just left unsigned", async () => {
    const { session, state, deps } = setup();
    session.start();
    await settled();
    deps.api.read.mockResolvedValue(pending);
    deps.send.mockRejectedValue(new LinkSendError("rejected"));
    session.send(open);
    await settled();
    expect(state()).toMatchObject({ checking: false, notice: { kind: "notSent" } });
    expect(deps.api.verify).not.toHaveBeenCalled();
  });
});

describe("telling the server", () => {
  const paid = async (over: Parameters<typeof setup>[0] = {}) => {
    const all = setup(over);
    settle.mockResolvedValue(PAID);
    all.deps.api.verify.mockResolvedValue({ ...open, pending: true });
    const stop = all.session.start();
    await settled();
    if (!over.pending) await all.session.send(open);
    await settled();
    return { ...all, stop };
  };

  it.each([["right after sending", {}], ["after finding it paid", { pending: saved }]])("%s: again until it says completed", async (_, over) => {
    const { state, deps } = await paid(over);
    const shown = state();
    expect(shown.done).not.toBeNull();
    expect(deps.api.verify.mock.calls).toEqual([[ID, HASH]]);
    deps.api.verify.mockRejectedValueOnce(new LinkApiError("network"));
    await after(6);
    expect(deps.api.verify).toHaveBeenCalledTimes(2);
    deps.api.verify.mockResolvedValue(completed);
    await after(12);
    expect(deps.api.verify).toHaveBeenCalledTimes(3);
    await after(600);
    expect(deps.api.verify).toHaveBeenCalledTimes(3);
    expect(state()).toBe(shown);
  });

  it("goes on after leaving the screen, and gives up after 5 tries", async () => {
    const { deps, stop } = await paid();
    stop();
    await after(600);
    expect(deps.api.verify).toHaveBeenCalledTimes(5);
  });
});

describe("the owner", () => {
  it("is told apart by the address, and their open link stays fresh", async () => {
    const { session, state, deps } = setup({ wallet: MARIO });
    session.start();
    await settled();
    expect(state().own).toBe(true);
    deps.api.read.mockResolvedValue(completed);
    await after(3);
    expect(state()).toMatchObject({ link: completed, own: true });
    expect(deps.api.list).not.toHaveBeenCalled();
  });

  it("is told apart by their list once it is closed", async () => {
    const { session, state, deps } = setup({ wallet: MARIO });
    deps.api.read.mockResolvedValue(completed);
    deps.api.list.mockResolvedValue([{ ...completed, id: ID, createdAt: 1 }]);
    session.start();
    await settled();
    expect(state()).toMatchObject({ link: completed, own: true });
  });

  it("says whose wallet sent it when it is found paid without a session", async () => {
    const { session, state } = setup({ wallet: null, signedIn: false, pending: saved });
    settle.mockResolvedValue(PAID);
    session.start();
    await settled();
    expect(state().done).toEqual({ ...done, networkCost: "paid:900" });
  });

  it("isn't looked for without a session, and a failed list hides nothing", async () => {
    const guest = setup({ wallet: null, signedIn: false });
    guest.deps.api.read.mockResolvedValue(completed);
    guest.session.start();
    await settled();
    expect(guest.deps.api.list).not.toHaveBeenCalled();

    const ana = setup();
    ana.deps.api.read.mockResolvedValue(completed);
    ana.deps.api.list.mockRejectedValue(new LinkApiError("network"));
    ana.session.start();
    await settled();
    expect(ana.state()).toMatchObject({ link: completed, own: false });
  });

  it("cancels", async () => {
    const { session, state } = setup({ wallet: MARIO });
    session.start();
    await settled();
    expect(await session.cancel()).toBe(true);
    expect(state()).toMatchObject({ link: { status: "cancelled" }, own: true });
  });

  it("hears when cancelling failed, and sees the real state", async () => {
    const { session, state, deps } = setup({ wallet: MARIO });
    session.start();
    await settled();
    deps.api.cancel.mockRejectedValue(new LinkApiError("network"));
    expect(await session.cancel()).toBe(false);
    expect(state().link).toEqual(open);
    deps.api.read.mockResolvedValue(completed);
    expect(await session.cancel()).toBe(true);
    expect(state().link).toEqual(completed);
  });
});

describe("sending", () => {
  const ready = async (over: Parameters<typeof setup>[0] = {}) => {
    const all = setup(over);
    all.session.start();
    await settled();
    return all;
  };

  it("locks at once: two taps send once", async () => {
    const { session, state, deps } = await ready();
    let finish = (_: Awaited<ReturnType<SessionDeps["send"]>>) => {};
    deps.send.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    session.send(open);
    session.send(open);
    expect(state().active).toEqual(open);
    expect(deps.send).toHaveBeenCalledTimes(1);
    finish({ ...PAID, networkCost: "free" });
    await settled();
    expect(state()).toMatchObject({ active: null, done: { ...done, networkCost: "free" } });
    expect(deps.record).toHaveBeenCalledExactlyOnceWith({ ...done, networkCost: "free" });
  });

  it("checks nothing while it runs", async () => {
    const { session, deps, show } = await ready();
    deps.send.mockReturnValue(new Promise(() => {}));
    session.send(open);
    show(false);
    show(true);
    await after(60);
    expect(deps.api.read).toHaveBeenCalledTimes(1);
  });

  it("a check that was on its way can't unlock it", async () => {
    const { session, state, deps, show } = await ready();
    let answer = (_: PublicLink) => {};
    deps.api.read.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    show(false);
    show(true);
    deps.send.mockReturnValue(new Promise(() => {}));
    session.send(open);
    answer(completed);
    await settled();
    expect(state()).toMatchObject({ active: open, link: open });
  });

  it.each([
    ["rejected", { kind: "notSent" }],
    ["not-started", { kind: "notStarted" }],
    ["closed", { kind: "notStarted" }],
    ["own-link", { kind: "notStarted" }],
    ["uncovered", { kind: "notStarted" }],
  ] as const)("%s: reads the link again before unlocking", async (code, notice) => {
    const { session, state, deps } = await ready();
    deps.send.mockRejectedValue(new LinkSendError(code));
    let answer = (_: PublicLink) => {};
    deps.api.read.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    session.send(open);
    await settled();
    expect(state().active).toEqual(open);
    answer(open);
    await settled();
    expect(state()).toMatchObject({ active: null, sending: null, link: open, notice });
  });

  it("never offers the button on old data after a failure", async () => {
    const { session, state, deps } = await ready();
    deps.send.mockRejectedValue(new LinkSendError("not-started"));
    deps.api.read.mockRejectedValue(new LinkApiError("network"));
    session.send(open);
    await settled();
    expect(state()).toMatchObject({ active: null, link: null, error: "network" });
  });

  it("unlocks after an unexpected error before sending", async () => {
    const { session, state, deps } = await ready();
    deps.send.mockRejectedValue(new Error("No wallet connected"));
    session.send(open);
    await settled();
    expect(state()).toMatchObject({ active: null, notice: { kind: "notStarted" } });
  });

  it("unlocks without a notice when the balance no longer covers it", async () => {
    const { session, state, deps } = await ready();
    deps.send.mockResolvedValue({ kind: "short" });
    session.send(open);
    await settled();
    expect(state()).toMatchObject({ active: null, notice: null, link: open });
  });

  it("altered data ends it for good", async () => {
    const { session, state, deps, show } = await ready();
    deps.send.mockRejectedValue(new LinkSendError("changed"));
    session.send(open);
    await settled();
    show(false);
    show(true);
    await settled();
    expect(state()).toMatchObject({ active: null, link: null, error: "tampered" });
    expect(deps.api.read).toHaveBeenCalledTimes(1);
  });

  it("without a clear result it confirms, then ends paid", async () => {
    const { session, state, deps, save } = await ready();
    settle.mockResolvedValue({ kind: "pending" });
    deps.send.mockImplementation(async () => {
      save(saved);
      return { kind: "unknown" };
    });
    session.send(open);
    await settled();
    expect(state()).toMatchObject({ active: null, sending: saved, done: null, notice: null });
    settle.mockResolvedValue(PAID);
    await after(3);
    expect(state().done).toEqual({ ...done, networkCost: "paid:900" });
  });

  it("already running elsewhere: confirms, and unlocks once nothing is pending", async () => {
    const { session, state, deps, save } = await ready();
    settle.mockResolvedValue({ kind: "pending" });
    deps.send.mockImplementation(async () => {
      save(saved);
      throw new LinkSendError("already-sending");
    });
    session.send(open);
    await settled();
    expect(state()).toMatchObject({ active: null, sending: saved });
    settle.mockResolvedValue({ kind: "dead" });
    await after(3);
    expect(state()).toMatchObject({ sending: null, link: open, notice: { kind: "notSent" } });
  });

  it("the next tap clears the notice", async () => {
    const { session, state, deps } = await ready();
    deps.send.mockRejectedValueOnce(new LinkSendError("rejected"));
    session.send(open);
    await settled();
    deps.send.mockReturnValue(new Promise(() => {}));
    session.send(open);
    expect(state().notice).toBeNull();
  });
});

describe("a send left without a result", () => {
  it("confirms at once, before Base answers", () => {
    const { session, state } = setup({ pending: saved });
    settle.mockReturnValue(new Promise(() => {}));
    session.start();
    expect(state().sending).toEqual(saved);
  });

  it("ends paid: records, tells the server, forgets it", async () => {
    const { session, state, deps, saved: left } = setup({ pending: saved });
    settle.mockResolvedValue(PAID);
    deps.record.mockImplementation(() => void expect(left()).not.toBeNull());
    session.start();
    await settled();
    expect(state()).toMatchObject({ done: { ...done, networkCost: "paid:900" }, sending: null });
    expect(deps.record).toHaveBeenCalledTimes(1);
    expect(deps.api.verify).toHaveBeenCalledExactlyOnceWith(ID, HASH);
    expect(left()).toBeNull();
    await after(60);
    expect(deps.api.read).not.toHaveBeenCalled();
  });

  it("still ends paid when recording fails", async () => {
    const { session, state, deps } = setup({ pending: saved });
    settle.mockResolvedValue(PAID);
    deps.record.mockImplementation(() => {
      throw new Error("full");
    });
    session.start();
    await settled();
    expect(state().done).toMatchObject({ txHash: HASH });
  });

  it("expired and unused: says so and offers the link again", async () => {
    const { session, state, saved: left } = setup({ pending: saved });
    settle.mockResolvedValue({ kind: "dead" });
    session.start();
    await settled();
    expect(state()).toMatchObject({ sending: null, link: open, notice: { kind: "notSent" } });
    expect(left()).toBeNull();
  });

  it("keeps confirming while Base can't be read", async () => {
    const { session, state, deps } = setup({ pending: saved });
    settle.mockRejectedValue(new Error("network"));
    session.start();
    await after(300);
    expect(state().sending).toEqual(saved);
    session.send(open);
    expect(deps.send).not.toHaveBeenCalled();
  });
});

describe("another account, or leaving", () => {
  it("drops an answer that comes late", async () => {
    const { session, state } = setup();
    const stop = session.start();
    stop();
    await settled();
    expect(state().link).toBeNull();
  });

  it("leaves a saved send for the next visit when Base answers late", async () => {
    const { session, deps, saved: left } = setup({ pending: saved });
    settle.mockResolvedValue(PAID);
    session.start()();
    await settled();
    expect(deps.record).not.toHaveBeenCalled();
    expect(left()).toEqual(saved);
  });

  it("records a send that ends later, without showing it", async () => {
    const { session, state, deps } = setup();
    const stop = session.start();
    await settled();
    let finish = (_: Awaited<ReturnType<SessionDeps["send"]>>) => {};
    deps.send.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    session.send(open);
    stop();
    finish(PAID);
    await settled();
    expect(deps.record).toHaveBeenCalledTimes(1);
    expect(state().done).toBeNull();
  });

  it("can start again, as React does in development", async () => {
    const { session, state } = setup();
    session.start()();
    session.start();
    await settled();
    expect(state().link).toEqual(open);
  });
});

describe("noticeOf", () => {
  it("names the gas only when that is what's missing", () => {
    const cause = new NotEnoughUsdcForGas(5n);
    expect(noticeOf(new LinkSendError("uncovered", { cause: new Error("wrapped", { cause }) }))).toEqual({ kind: "gas", cause });
    expect(noticeOf(new LinkSendError("uncovered", { cause: new SponsorshipRefused("no") }))).toEqual({ kind: "notStarted" });
  });
});
