import { describe, expect, it } from "vitest";
import type { Address } from "viem";
import type { PendingSend } from "./pending-send";
import type { PublicLink } from "./rules";
import { displayCents, isOver, linkScreen, nextCheckDelay, type LinkScreenInput, type OpenLink } from "./screen-state";

const MARIO = "0x1111111111111111111111111111111111111111" as Address;
const ANA = "0x2222222222222222222222222222222222222222" as Address;
const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

const open: OpenLink = {
  status: "open",
  name: "Mario",
  units: "20000000",
  address: MARIO,
  salt: `0x${"cd".repeat(32)}`,
  expiresAt: NOW + DAY,
  pending: false,
  serverNow: NOW,
};
const closed = { name: "Mario", units: "20000000", serverNow: NOW };
const sending: PendingSend = {
  id: "x", wallet: ANA, address: MARIO, units: "20000000", name: "Mario", fromBlock: "1", validBefore: NOW / 1_000 + 600,
};

const screen = (input: Partial<LinkScreenInput> = {}) =>
  linkScreen({ link: open, error: null, sending: null, sent: null, signedIn: true, wallet: ANA, balance: 85_400_000n, clockOffset: 0, now: NOW, ...input });

describe("an open link", () => {
  it("is ready with a session and enough balance", () => expect(screen()).toEqual({ kind: "ready", link: open }));
  it("is ready with the exact balance", () => expect(screen({ balance: 20_000_000n }).kind).toBe("ready"));

  it("is short one cent below, asking for ten cents more", () =>
    expect(screen({ balance: 19_990_000n })).toEqual({ kind: "short", link: open, missing: 10_000n, suggested: 110_000n }));
  it("is short with an empty balance", () =>
    expect(screen({ balance: 0n })).toMatchObject({ kind: "short", missing: 20_000_000n, suggested: 20_100_000n }));

  it("asks a guest to sign up", () =>
    expect(screen({ signedIn: false, wallet: null, balance: null })).toEqual({ kind: "guest", link: open }));

  it("shows its owner their view, in any case and before the balance", () => {
    expect(screen({ wallet: MARIO, balance: null })).toEqual({ kind: "owner", link: open });
    const address = "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd" as Address;
    const upper = `0x${address.slice(2).toUpperCase()}` as Address;
    expect(screen({ link: { ...open, address }, wallet: upper }).kind).toBe("owner");
  });
});

describe("what isn't known yet is loading", () => {
  it("the balance, never short", () => expect(screen({ balance: null }).kind).toBe("loading"));
  it("the session, never guest", () => expect(screen({ signedIn: null, wallet: null, balance: null }).kind).toBe("loading"));
  it("the session, even if the server failed: a send may be saved", () =>
    expect(screen({ signedIn: null, wallet: null, link: null, error: "network" }).kind).toBe("loading"));
  it("the wallet of a new account", () => expect(screen({ wallet: null, balance: null }).kind).toBe("loading"));
  it.each(["network", "not-found", "tampered"])("the wallet, even if the server answered %s", (error) =>
    expect(screen({ wallet: null, link: null, error }).kind).toBe("loading"));
  it("the link", () => expect(screen({ link: null }).kind).toBe("loading"));
});

describe("a link that is not open", () => {
  it("completed, with its amount and date", () =>
    expect(screen({ link: { ...closed, status: "completed", completedAt: NOW - 5 } })).toEqual({
      kind: "completed", name: "Mario", units: 20_000_000n, completedAt: NOW - 5,
    }));
  it.each(["expired", "cancelled"] as const)("%s, with the name only", (status) =>
    expect(screen({ link: { ...closed, status, pending: false } })).toEqual({ kind: status, name: "Mario" }));
  it("blocked", () => expect(screen({ link: { status: "blocked", serverNow: NOW } })).toEqual({ kind: "blocked" }));
  it("looks the same without a session", () =>
    expect(screen({ link: { ...closed, status: "cancelled", pending: false }, signedIn: false, wallet: null }).kind).toBe("cancelled"));
});

describe("errors", () => {
  it.each([
    ["not-found", "missing"],
    ["disabled", "disabled"],
    ["blocked", "blocked"],
    ["tampered", "tampered"],
    ["network", "unreachable"],
    ["unavailable", "unreachable"],
    ["rate-limited", "unreachable"],
    ["anything", "unreachable"],
  ])("%s is %s", (error, kind) => expect(screen({ link: null, error })).toMatchObject({ kind }));

  it.each(["tampered", "not-found", "disabled", "blocked"])("%s hides a link already read", (error) =>
    expect(screen({ error })).not.toHaveProperty("link"));
  it("a failed refresh keeps the link already read", () => expect(screen({ error: "network" }).kind).toBe("ready"));
});

describe("the server's clock decides the expiry", () => {
  it("at that instant", () => {
    expect(screen({ now: open.expiresAt - 1 }).kind).toBe("ready");
    expect(screen({ now: open.expiresAt })).toEqual({ kind: "expired", name: "Mario" });
  });
  it.each([2 * DAY, -2 * DAY])("with a phone %i ms off", (wrong) => {
    const clock = { clockOffset: -wrong };
    expect(screen({ ...clock, now: NOW + wrong }).kind).toBe("ready");
    expect(screen({ ...clock, now: NOW + DAY + wrong }).kind).toBe("expired");
  });
  it("for its owner too", () => expect(screen({ wallet: MARIO, now: open.expiresAt }).kind).toBe("expired"));
});

describe("a send without a result is always confirming", () => {
  const cases: [string, Partial<LinkScreenInput>][] = [
    ["the server down", { link: null, error: "network" }],
    ["the link missing", { link: null, error: "not-found" }],
    ["the link altered", { error: "tampered" }],
    ["links turned off", { error: "disabled" }],
    ["the link expired", { now: open.expiresAt + 1 }],
    ...(["expired", "cancelled"] as const).map(
      (status): [string, Partial<LinkScreenInput>] => [`the link ${status}`, { link: { ...closed, status, pending: true } as PublicLink }],
    ),
    ["the link completed", { link: { ...closed, status: "completed", completedAt: NOW } }],
    ["the link blocked", { link: { status: "blocked", serverNow: NOW } }],
    ["no balance", { balance: 0n }],
    ["the balance unread", { balance: null }],
    ["no session", { signedIn: false, wallet: null }],
    ["nothing read yet", { link: null, balance: null }],
  ];
  it.each(cases)("with %s", (_, input) => expect(screen({ ...input, sending }).kind).toBe("confirming"));
  it("when it runs in this tab and isn't saved yet", () => expect(screen({ sending: "running" })).toEqual({ kind: "confirming", by: null }));

  const by = (input: Partial<LinkScreenInput>) => screen({ sending, ...input });
  const MINUTE = 60_000;
  it("says by when we'll know: a minute past its expiry, on a whole minute", () => {
    expect(by({})).toEqual({ kind: "confirming", by: NOW + 11 * MINUTE });
    const later = { ...sending, validBefore: sending.validBefore + 1 };
    expect(by({ sending: later })).toEqual({ kind: "confirming", by: NOW + 12 * MINUTE });
  });
  it("says it by the phone's clock", () =>
    expect(by({ clockOffset: 5 * MINUTE, now: NOW - 5 * MINUTE })).toEqual({ kind: "confirming", by: NOW + 6 * MINUTE }));
  it("stops promising a time once it passes", () => {
    expect(by({ now: NOW + 11 * MINUTE - 1 })).toMatchObject({ by: NOW + 11 * MINUTE });
    expect(by({ now: NOW + 11 * MINUTE })).toEqual({ kind: "confirming", by: null });
  });
});

describe("a link this device already sent to", () => {
  const sent = NOW / 1_000 - 60;
  const closed = (status: "expired" | "cancelled"): PublicLink => ({ status, name: "Mario", units: "20000000", pending: false, serverNow: NOW });
  it.each([["open", {}], ["past its expiry", { now: open.expiresAt + 1 }], ["without a session", { signedIn: false, wallet: null }], ["with no balance", { balance: 0n }], ["expired", { link: closed("expired") }], ["cancelled", { link: closed("cancelled") }]])(
    "is completed, never offered: %s", (_, input) =>
      expect(screen({ sent, ...input })).toEqual({ kind: "completed", name: "Mario", units: 20_000_000n, completedAt: sent * 1_000 }));
  it("only claims the money didn't move when it is known", () => {
    const down = { link: null, error: "network" };
    expect(screen(down)).toEqual({ kind: "unreachable", sent: null });
    expect(screen({ ...down, sent })).toEqual({ kind: "unreachable", sent });
    expect(screen({ ...down, sent: "unknown" })).toEqual({ kind: "unreachable", sent: "unknown" });
  });
  it("is still offered when storage can't tell: USDC takes it once", () => expect(screen({ sent: "unknown" }).kind).toBe("ready"));
});

describe("nextCheckDelay", () => {
  it("waits longer each time, up to 30 s", () =>
    expect([0, 1, 2, 3, 4, 5, 50].map(nextCheckDelay)).toEqual([3_000, 5_000, 10_000, 20_000, 30_000, 30_000, 30_000]));
});

describe("displayCents", () => {
  it("never shows more balance than there is", () => {
    expect(displayCents(19_999_999n, "down")).toBe(19_990_000n);
    expect(displayCents(20_000_000n, "down")).toBe(20_000_000n);
  });
  it("never asks for less than what is missing", () => {
    expect(displayCents(1n, "up")).toBe(10_000n);
    expect(displayCents(110_000n, "up")).toBe(110_000n);
  });
});

describe("whether the link is over for this person", () => {
  const over = (input: Partial<Parameters<typeof isOver>[0]> = {}) => isOver({ kind: "ready", done: false, sent: null, ...input });

  it.each(["completed", "expired", "cancelled", "missing", "blocked", "tampered", "owner"] as const)("%s", (kind) => expect(over({ kind })).toBe(true));
  it.each(["loading", "guest", "ready", "short", "confirming", "disabled", "unreachable"] as const)("not %s", (kind) => expect(over({ kind })).toBe(false));
  it("once sent, whatever the screen says", () => {
    expect(over({ done: true })).toBe(true);
    expect(over({ kind: "unreachable", sent: 5 })).toBe(true);
  });
  it("not when it can't be known", () => expect(over({ sent: "unknown" })).toBe(false));
});
