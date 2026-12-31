import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Address } from "viem";
import { LinkApiError, type LinkApi } from "./client";
import { readPendingLink, rememberLink, type PendingLink } from "./pending-link";
import { savePendingSend, saveSent } from "./pending-send";
import { checkReminder, visibleTopUp, type Reminder } from "./reminder";
import type { PublicLink } from "./rules";

const ID = "WeAf6ZoWeAf6ZoWeAf6Zo1";
const OTHER = "Uiz76cR6EAYKjFxn1L2UM4";
const MARIO = "0x1111111111111111111111111111111111111111" as Address;
const ANA = "0x2222222222222222222222222222222222222222" as Address;
const EVE = "0x3333333333333333333333333333333333333333" as Address;
const NOW = 1_800_000_000_000;
const pending: PendingLink = { id: ID, name: "Mario", units: "20000000", until: NOW + 1_000, resume: false };
const send = { id: ID, wallet: ANA, address: MARIO, units: "20000000", name: "Mario", fromBlock: "9", validBefore: 2_600 };
const open = { status: "open", name: "Mario", units: "20000000", address: MARIO, salt: "0x", expiresAt: NOW + 5_000, pending: false, serverNow: NOW } as PublicLink;
const closed = { name: "Mario", units: "20000000", pending: false, serverNow: NOW };

function setup() {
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
  rememberLink(storage, pending);
  const read = vi.fn<LinkApi["read"]>(async () => open);
  const check = () => checkReminder(ANA, { api: { read }, storage, now: () => NOW });
  return { storage, read, check, left: () => readPendingLink(storage, NOW) };
}

let s: ReturnType<typeof setup>;
beforeEach(() => void (s = setup()));

it("reminds of an open link, once read again", async () => {
  expect(await s.check()).toEqual({ kind: "pending", pending, address: MARIO });
  expect(s.read).toHaveBeenCalledWith(ID);
});

it("asks nobody when nothing is saved", async () => {
  s.storage.removeItem("ruma:pending-link");
  expect(await s.check()).toBe("gone");
  expect(s.read).not.toHaveBeenCalled();
});

describe("a link that no longer takes a send is forgotten", () => {
  it.each<[string, PublicLink]>([
    ["completed", { ...closed, status: "completed", completedAt: NOW }],
    ["expired", { ...closed, status: "expired" }],
    ["cancelled", { ...closed, status: "cancelled" }],
    ["blocked", { status: "blocked", serverNow: NOW }],
    ["one's own", { ...open, address: ANA } as PublicLink],
  ])("%s", async (_, link) => {
    s.read.mockResolvedValue(link);
    expect(await s.check()).toBe("gone");
    expect(s.left()).toBeNull();
  });
  it.each(["not-found", "blocked", "tampered"])("the server says %s", async (code) => {
    s.read.mockRejectedValue(new LinkApiError(code));
    expect(await s.check()).toBe("gone");
    expect(s.left()).toBeNull();
  });
});

it.each(["network", "unavailable", "rate-limited", "disabled"])("isn't shown nor deleted when the read fails with %s", async (code) => {
  s.read.mockRejectedValue(new LinkApiError(code));
  expect(await s.check()).toBe("unknown");
  expect(s.left()).toEqual(pending);
});

describe("a send already made", () => {
  it("paid from here: forgotten, whatever the server says", async () => {
    saveSent(s.storage, ANA, ID, 5);
    expect(await s.check()).toBe("gone");
    expect(s.left()).toBeNull();
  });
  it("paid while reading", async () => {
    s.read.mockImplementation(async () => (saveSent(s.storage, ANA, ID, 5), open));
    expect(await s.check()).toBe("gone");
  });
  it("without a result yet: confirming, never an invitation", async () => {
    savePendingSend(s.storage, ANA, ID, send);
    expect(await s.check()).toMatchObject({ kind: "confirming" });
  });
  it("from another account says nothing about this one", async () => {
    savePendingSend(s.storage, EVE, ID, { ...send, wallet: EVE });
    saveSent(s.storage, EVE, ID, 5);
    expect(await s.check()).toMatchObject({ kind: "pending" });
  });
});

it("doesn't come back if it was closed while reading", async () => {
  s.read.mockImplementation(async () => (s.storage.removeItem("ruma:pending-link"), open));
  expect(await s.check()).toBe("gone");
});

it("leaves a newer link alone", async () => {
  s.read.mockImplementation(async () => {
    rememberLink(s.storage, { ...pending, id: OTHER });
    return { ...closed, status: "cancelled" };
  });
  await s.check();
  expect(s.left()?.id).toBe(OTHER);
});

describe("whether to say what is missing", () => {
  const saved = { ...pending, suggested: "12100000" };
  const reminder: Reminder = { kind: "pending", pending: saved, address: MARIO };
  const show = (over: object = {}) => visibleTopUp({ saved, reminder, balance: 8_000_000n, failed: false, ...over });
  const text = { name: "Mario", missing: 12_000_000n, suggested: 12_100_000n };

  it("says it for an open link", () => expect(show()).toEqual(text));
  it("says it even if the link couldn't be read again", () => expect(show({ reminder: "unknown" })).toEqual(text));
  it("uses what was saved when the balance can't be read", () => expect(show({ balance: null, failed: true })).toEqual(text));
  it("keeps the last balance when a refresh fails", () =>
    expect(show({ balance: 15_000_000n, failed: true })).toMatchObject({ missing: 5_000_000n }));

  it.each<[string, object]>([
    ["nothing saved", { saved: null }],
    ["the link not read yet", { reminder: null }],
    ["the balance not read yet", { balance: null }],
    ["a link that is gone", { reminder: "gone" }],
    ["a send without a result", { reminder: { ...reminder, kind: "confirming" } }],
    ["enough balance", { balance: 20_000_000n }],
  ])("says nothing with %s", (_, over) => expect(show(over)).toBeNull());
});
