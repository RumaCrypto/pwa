import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encodeAbiParameters, encodeEventTopics, erc20Abi, type Address, type Hex, type Log } from "viem";
import { SigningFailed } from "../gas/pimlico/sender";
import { receiptFor } from "../receipt/receipt";
import { readReceipt, saveReceipt } from "../receipt/store";
import { USDC_ADDRESS_BASE } from "../usdc";
import { AUTHORIZATION_USED } from "./chain";
import { LinkApiError } from "./client";
import { linkIdFor, linkNonce, type LinkFields } from "./fingerprint";
import { createLinkSession, type LinkState, type SessionDeps } from "./link-session";
import { savePendingSend, type PendingSend } from "./pending-send";
import type { PublicLink } from "./rules";
import { linkScreen, type OpenLink } from "./screen-state";
import { forgetTabSend, sendLink } from "./send-link";

/** The real session, send and Base decisions together: only the server, the wallet and the network are fake. */
const MARIO = "0x1111111111111111111111111111111111111111" as Address;
const ANA = "0x2222222222222222222222222222222222222222" as Address;
const HASH: Hex = `0x${"ab".repeat(32)}`;
const NOW = 1_800_000_000_000;
const HEAD = { number: 1_000n, timestamp: NOW / 1_000 };
const fields: LinkFields = { address: MARIO, units: 20_000_000n, name: "Mario", salt: `0x${"cd".repeat(32)}` };
const ID = linkIdFor(fields);
const open: OpenLink = { status: "open", name: "Mario", units: "20000000", address: MARIO, salt: fields.salt, expiresAt: NOW + 1e8, pending: false, serverNow: NOW };
const completed: PublicLink = { status: "completed", name: "Mario", units: "20000000", completedAt: NOW, serverNow: NOW };
const saved: PendingSend = { id: ID, wallet: ANA, address: MARIO, units: "20000000", name: "Mario", fromBlock: "990", validBefore: HEAD.timestamp + 600 };

const log = (topics: unknown, data: Hex) => ({ address: USDC_ADDRESS_BASE, topics, data }) as unknown as Log;
const logs = [
  log(encodeEventTopics({ abi: [AUTHORIZATION_USED], eventName: "AuthorizationUsed", args: { authorizer: ANA, nonce: linkNonce(ID) } }), "0x"),
  log(encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from: ANA, to: MARIO } }), encodeAbiParameters([{ type: "uint256" }], [fields.units])),
];

function phone() {
  const data = new Map<string, string>();
  const net = { used: false, down: false, timestamp: HEAD.timestamp, blocked: false, full: false };
  const online = <T,>(value: () => T) => vi.fn(async () => {
    if (net.down) throw new Error("offline");
    return value();
  });
  const guard = () => {
    if (net.blocked) throw new Error("SecurityError");
  };
  const storage = {
    get length() {
      guard();
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (key: string) => (guard(), data.get(key) ?? null),
    setItem: (key: string, value: string) => {
      guard();
      if (net.full) throw new Error("QuotaExceededError");
      data.set(key, value);
    },
    removeItem: (key: string) => (guard(), void data.delete(key)),
  };
  const chain = {
    head: online(() => ({ number: HEAD.number, timestamp: net.timestamp })),
    authorizationUsed: online(() => net.used),
    usedLogs: online(() => (net.used ? [{ txHash: HASH }] : [])),
    receipt: online(() => (net.used ? { status: "success" as const, blockNumber: 995n, logs } : null)),
    timestampOf: online(() => 2_002),
  };
  const api = {
    read: vi.fn(async (): Promise<PublicLink> => open),
    verify: vi.fn(async (): Promise<PublicLink> => open),
    list: vi.fn(async () => []),
    cancel: vi.fn(async (): Promise<PublicLink> => open),
  };
  const attempt = vi.fn(async () => ({ validBefore: saved.validBefore, fromBlock: 990n }));
  const record = vi.fn<SessionDeps["record"]>();
  let answer: { sent(): void; failed(error: Error): void; signed(): void } = { sent() {}, failed() {}, signed() {} };
  let show = () => {};
  /** A visit to the page; each one is another component, or another tab. */
  const visit = (signing = false) => {
    const session = createLinkSession({
      id: ID, wallet: ANA, signedIn: true, api, chain, storage, record,
      page: { hidden: () => false, onChange: (run) => ((show = run), () => {}) },
      send: () =>
        sendLink({ id: ID, ...fields }, ANA, {
          attempt, chain, storage,
          sign: () => (signing ? new Promise((resolve) => (answer.signed = () => resolve("0xab"))) : Promise.resolve("0xab")),
          submit: () =>
            new Promise((resolve, reject) => {
              answer.sent = () => {
                net.used = true;
                resolve(HASH);
              };
              answer.failed = reject;
            }),
          waitReceipt: async () => {},
          networkCost: () => "paid:900",
        }),
    });
    const stop = session.start();
    return { session, stop, state: session.getState, screen: () => screenOf(session.getState()) };
  };
  return { visit, show: () => show(), chain, net, api, storage, data, record, attempt, answer: () => answer };
}

const screenOf = ({ link, error, sending, sent }: LinkState) =>
  linkScreen({ link, error, sending, sent, signedIn: true, wallet: ANA, balance: 85_000_000n, clockOffset: 0, now: Date.now() }).kind;
const settled = () => vi.advanceTimersByTimeAsync(0);
const after = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1_000);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.spyOn(console, "error").mockImplementation(() => {});
  forgetTabSend(ANA, ID);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("two tabs confirming the same send", () => {
  const both = async () => {
    const p = phone();
    savePendingSend(p.storage, ANA, ID, saved);
    const tab = p.visit();
    await settled();
    expect(tab.screen()).toBe("confirming");
    // The other tab finds the result and clears the saved send.
    p.data.clear();
    return { ...p, tab };
  };

  it("ends paid when it was, even with the server down", async () => {
    const { tab, net, api } = await both();
    net.used = true;
    api.read.mockRejectedValue(new LinkApiError("network"));
    await after(3);
    expect(tab.state()).toMatchObject({ done: { txHash: HASH, units: 20_000_000n }, error: null });
  });

  it("keeps confirming while Base can't be read, and never offers the button", async () => {
    const { tab, net, api } = await both();
    net.down = true;
    api.read.mockRejectedValue(new LinkApiError("network"));
    await after(300);
    expect(tab.screen()).toBe("confirming");
    api.read.mockResolvedValue(open);
    await after(300);
    expect(tab.screen()).toBe("confirming");
    expect(api.read).not.toHaveBeenCalled();
  });

  it("says it wasn't sent once it expired unused", async () => {
    const { tab, net } = await both();
    net.timestamp = saved.validBefore + 1;
    await after(3);
    expect(tab.state()).toMatchObject({ sending: null, notice: { kind: "notSent" } });
    expect(tab.screen()).toBe("ready");
  });

  it("does the same when storage stops being readable", async () => {
    const p = phone();
    savePendingSend(p.storage, ANA, ID, saved);
    const tab = p.visit();
    await settled();
    p.net.blocked = true;
    await after(3);
    expect(tab.screen()).toBe("confirming");
    p.net.used = true;
    await after(5);
    expect(tab.state().done).toMatchObject({ txHash: HASH });
  });
});

describe("this tab's own earlier try", () => {
  it("says nothing about the send another tab made later", async () => {
    const p = phone();
    const tab = p.visit();
    await settled();
    p.attempt.mockRejectedValueOnce(new LinkApiError("network"));
    await tab.session.send(open);
    await settled();
    expect(tab.state().notice).toEqual({ kind: "notStarted" });
    tab.stop();

    savePendingSend(p.storage, ANA, ID, saved);
    const again = p.visit();
    await settled();
    p.data.clear();
    await after(3);
    expect(again.screen()).toBe("confirming");
    expect(again.state().notice).toBeNull();
  });
});

describe("leaving during a send and coming back", () => {
  const leave = async (signing = false) => {
    const p = phone();
    const first = p.visit(signing);
    await settled();
    void first.session.send(open);
    await settled();
    first.stop();
    const back = p.visit();
    await settled();
    expect(back.screen()).toBe("confirming");
    return { ...p, back };
  };

  it.each([false, true])("ends on the done screen when the first send is paid (still signing: %s)", async (signing) => {
    const { back, answer, net, api, record } = await leave(signing);
    if (signing) {
      answer().signed();
      await settled();
    }
    answer().sent();
    await settled();
    // Its own result is enough: neither Base nor the server has to answer.
    net.down = true;
    api.read.mockRejectedValue(new LinkApiError("network"));
    await after(3);
    expect(back.state().done).toMatchObject({ txHash: HASH, units: 20_000_000n, networkCost: "paid:900" });
    expect(record.mock.calls.every(([done]) => done.txHash === HASH)).toBe(true);
  });

  it("leaves the receipt in the sender's activity, though its done screen was never seen", async () => {
    const p = phone();
    p.record.mockImplementation((done) => saveReceipt(p.storage, done.wallet, receiptFor(ID, done, "Ana")));
    const { session, stop } = p.visit();
    await settled();
    void session.send(open);
    await settled();
    stop();
    p.answer().sent();
    await settled();
    expect(readReceipt(p.storage, ANA, HASH)).toEqual({ linkId: ID, txHash: HASH, units: "20000000", from: "Ana", to: "Mario", paidAt: 2_002 });
    expect(readReceipt(p.storage, MARIO, HASH)).toBeNull();
  });

  it("offers the link again when the first send moved nothing", async () => {
    const { back, answer } = await leave();
    answer().failed(new SigningFailed(Object.assign(new Error("no"), { code: 4001 })));
    await after(3);
    expect(back.state()).toMatchObject({ sending: null, link: open, notice: { kind: "notSent" } });
  });

  it("keeps confirming when the first send doesn't know and the saved copy is gone", async () => {
    const { back, answer, data, net, api } = await leave();
    answer().failed(new Error("fetch failed"));
    await settled();
    data.clear();
    api.read.mockRejectedValue(new LinkApiError("network"));
    await after(60);
    expect(back.screen()).toBe("confirming");
    net.used = true;
    await after(30);
    expect(back.state().done).toMatchObject({ txHash: HASH });
  });

  it("can send again once an unclear send expired unused", async () => {
    const { back, answer, net, attempt } = await leave();
    answer().failed(new Error("fetch failed"));
    await settled();
    net.timestamp = saved.validBefore + 1;
    await after(3);
    expect(back.screen()).toBe("ready");
    attempt.mockResolvedValue({ validBefore: net.timestamp + 600, fromBlock: 990n });
    void back.session.send(open);
    await settled();
    answer().sent();
    await settled();
    expect(back.state().done).toMatchObject({ txHash: HASH });
  });

  it("a later visit doesn't send again either, though the copy is gone", async () => {
    const { back, answer, data, attempt, visit } = await leave();
    answer().failed(new Error("fetch failed"));
    await settled();
    data.clear();
    back.stop();
    const again = visit();
    await settled();
    expect(again.screen()).toBe("confirming");
    expect(attempt).toHaveBeenCalledTimes(1);
  });
});

describe("a link this device already completed", () => {
  const paid = async () => {
    const p = phone();
    const first = p.visit();
    await settled();
    void first.session.send(open);
    await settled();
    p.answer().sent();
    await settled();
    expect(first.state().done).not.toBeNull();
    first.stop();
    // As after a reload.
    forgetTabSend(ANA, ID);
    return p;
  };

  it("never offers the button, even if the server still says open", async () => {
    const again = (await paid()).visit();
    await settled();
    expect(again.screen()).toBe("completed");
  });

  it("tells a server that never heard of it, at once", async () => {
    const p = await paid();
    p.api.read.mockResolvedValue({ ...open, pending: true });
    p.api.verify.mockClear().mockResolvedValue(completed);
    const again = p.visit();
    await settled();
    expect(p.api.verify).toHaveBeenCalledTimes(1);
    expect(again.state().link).toEqual(completed);
    expect(again.screen()).toBe("completed");
  });

  it("doesn't say the money didn't move when the server is down", async () => {
    const p = await paid();
    p.api.read.mockRejectedValue(new LinkApiError("network"));
    const again = p.visit();
    await settled();
    expect(again.state()).toMatchObject({ error: "network", sent: 2_002, notice: null });
  });

  it("never says it wasn't sent, nor sends again", async () => {
    const p = await paid();
    p.net.used = false;
    p.net.timestamp = saved.validBefore + 1;
    savePendingSend(p.storage, ANA, ID, saved);
    const again = p.visit();
    await settled();
    expect(again.state()).toMatchObject({ sending: null, notice: null });
    await again.session.send(open);
    expect(p.attempt).toHaveBeenCalledTimes(1);
  });

  it.each(["expired", "cancelled"] as const)("wins over a link that is now %s", async (status) => {
    const p = await paid();
    p.api.read.mockResolvedValue({ status, name: "Mario", units: "20000000", pending: false, serverNow: NOW });
    const again = p.visit();
    await settled();
    expect(again.screen()).toBe("completed");
  });

  it("can't rule it out when storage is blocked", async () => {
    const p = await paid();
    p.net.blocked = true;
    p.api.read.mockRejectedValue(new LinkApiError("network"));
    const again = p.visit();
    await settled();
    expect(again.state().sent).toBe("unknown");
  });
});

describe("a paid send that couldn't be marked", () => {
  it.each(["this tab", "an earlier visit"])("is still known in the tab when it was sent from %s", async (from) => {
    const p = phone();
    if (from === "an earlier visit") savePendingSend(p.storage, ANA, ID, saved);
    const tab = p.visit();
    await settled();
    if (from === "this tab") {
      void tab.session.send(open);
      await settled();
      p.answer().failed(new Error("fetch failed"));
      await settled();
    }
    p.net.full = true;
    p.net.used = true;
    await after(10);
    expect(tab.state().done).toMatchObject({ txHash: HASH });
    tab.stop();

    // Nothing else can tell: no saved copy, no Base, and a server that is behind.
    p.data.clear();
    p.net.down = true;
    const again = p.visit();
    await settled();
    expect(again.screen()).toBe("completed");
  });

  it("keeps its saved copy, which settles the same way after a reload", async () => {
    const p = phone();
    savePendingSend(p.storage, ANA, ID, saved);
    p.net.full = true;
    p.net.used = true;
    const tab = p.visit();
    await settled();
    tab.stop();
    forgetTabSend(ANA, ID);
    const again = p.visit();
    await settled();
    expect(again.state().done).toMatchObject({ txHash: HASH });
  });
});

describe("someone else completes it first", () => {
  const tap = async (setup: (p: ReturnType<typeof phone>) => void) => {
    const p = phone();
    const tab = p.visit();
    await settled();
    p.attempt.mockRejectedValue(new LinkApiError("closed"));
    p.api.read.mockResolvedValue(completed);
    setup(p);
    await tab.session.send(open);
    await settled();
    return { ...p, tab };
  };

  it("says so, once Base confirms this wallet sent nothing", async () => {
    const { tab } = await tap(() => {});
    expect(tab.state()).toMatchObject({ link: completed, notice: { kind: "byOther" } });
  });

  it("doesn't when it was this wallet, from another device", async () => {
    const { tab } = await tap(({ net }) => void (net.used = true));
    expect(tab.state()).toMatchObject({ link: completed, notice: null });
  });

  it("confirms until Base can tell", async () => {
    // The network goes down right after the tap.
    const { tab, net } = await tap(({ net }) => void (net.down = true));
    expect(tab.screen()).toBe("confirming");
    net.down = false;
    await after(3);
    expect(tab.state()).toMatchObject({ link: completed, sending: null, notice: { kind: "byOther" } });
  });

  it("asks Base only once, and never goes back to confirming", async () => {
    const { tab, net, chain, show } = await tap(() => {});
    expect(tab.state().notice).toEqual({ kind: "byOther" });
    chain.authorizationUsed.mockClear();
    net.down = true;
    show();
    await settled();
    expect(tab.screen()).toBe("completed");
    expect(tab.state().notice).toEqual({ kind: "byOther" });
    expect(chain.authorizationUsed).not.toHaveBeenCalled();
  });

  it("keeps the plain notice when the link was blocked", async () => {
    const { tab } = await tap(({ api }) => void api.read.mockResolvedValue({ status: "blocked", serverNow: NOW }));
    expect(tab.screen()).toBe("blocked");
    expect(tab.state().notice).toEqual({ kind: "notStarted" });
  });
});
