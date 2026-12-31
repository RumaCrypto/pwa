import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Address, Hex } from "viem";
import { convert } from "../money/money";
import { toMoney } from "../money/amount-input";
import type { CurrencyCode } from "../money/currencies";
import { FLAGS } from "../flags";
import {
  afterSignIn,
  forgetLink,
  forgetUnlessResuming,
  gasTopUp,
  markResumed,
  pendingLinkFor,
  readPendingLink,
  rememberLink,
  resumePath,
  suggestedDraft,
  topUpFor,
  type PendingLink,
} from "./pending-link";
import type { OpenLink } from "./screen-state";

vi.mock("../flags", () => ({ FLAGS: { requestLinks: true } }));

const ID = "WeAf6ZoWeAf6ZoWeAf6Zo1";
const OTHER = "Uiz76cR6EAYKjFxn1L2UM4";
const KEY = "ruma:pending-link";
const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const saved: PendingLink = { id: ID, name: "José", units: "20000000", until: NOW + DAY, resume: true, suggested: "12100000" };

function memory(raw?: string) {
  const data = new Map<string, string>(raw === undefined ? [] : [[KEY, raw]]);
  const storage = {
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
  return { data, storage };
}

const blocked = () => {
  const fail = () => {
    throw new DOMException("denied", "SecurityError");
  };
  return { length: 0, key: fail, getItem: fail, setItem: fail, removeItem: fail };
};

const BAD: [string, string][] = [
  ["broken JSON", "{"],
  ["null", "null"],
  ["a list", "[]"],
  ["another site as id", JSON.stringify({ ...saved, id: "//evil.com" })],
  ["a path as id", JSON.stringify({ ...saved, id: "../settings" })],
  ["a URL as id", JSON.stringify({ ...saved, id: "https://evil.com/p/x" })],
  ["an id with more after it", JSON.stringify({ ...saved, id: `${ID}/../../settings` })],
  ["an id with a line break", JSON.stringify({ ...saved, id: `${ID}\n` })],
  ["a list as id", JSON.stringify({ ...saved, id: [ID] })],
  ["no name", JSON.stringify({ ...saved, name: undefined })],
  ["a name no link can have", JSON.stringify({ ...saved, name: "Soporte Ruma" })],
  ["an amount no link can have", JSON.stringify({ ...saved, units: "900000000" })],
  ["an amount that isn't text", JSON.stringify({ ...saved, units: 20_000_000 })],
  ["no expiry", JSON.stringify({ ...saved, until: undefined })],
  ["an expiry as text", JSON.stringify({ ...saved, until: String(NOW + DAY) })],
  ["resume as text", JSON.stringify({ ...saved, resume: "yes" })],
  ["an unreadable suggestion", JSON.stringify({ ...saved, suggested: "12.1" })],
  ["a zero suggestion", JSON.stringify({ ...saved, suggested: "0" })],
  ["an unreadable gas cost", JSON.stringify({ ...saved, gas: "-1" })],
  ["an endless suggestion", JSON.stringify({ ...saved, suggested: "9".repeat(40) })],
];

describe("remembering a link", () => {
  it("keeps it until its time, then deletes it", () => {
    const { data, storage } = memory();
    rememberLink(storage, saved);
    expect([...data.keys()]).toEqual([KEY]);
    expect(readPendingLink(storage, NOW + DAY - 1)).toEqual(saved);
    expect(readPendingLink(storage, NOW + DAY)).toBeNull();
    expect(data.size).toBe(0);
  });

  it("holds one at a time: the last", () => {
    const { storage } = memory();
    rememberLink(storage, saved);
    rememberLink(storage, { ...saved, id: OTHER });
    expect(readPendingLink(storage, NOW)?.id).toBe(OTHER);
  });

  it.each(BAD)("deletes %s", (_, raw) => {
    const { data, storage } = memory(raw);
    expect(readPendingLink(storage, NOW)).toBeNull();
    expect(data.size).toBe(0);
  });

  it("returns only what it knows", () => {
    const { storage } = memory(JSON.stringify({ ...saved, next: "//evil.com" }));
    expect(readPendingLink(storage, NOW)).toEqual(saved);
  });

  it("forgets one link without touching another", () => {
    const { storage } = memory(JSON.stringify(saved));
    forgetLink(storage, OTHER);
    expect(readPendingLink(storage, NOW)).toEqual(saved);
    forgetLink(storage, ID);
    expect(readPendingLink(storage, NOW)).toBeNull();
  });

  it("forgets whatever there is without an id", () => {
    const { data, storage } = memory("{");
    forgetLink(storage);
    expect(data.size).toBe(0);
  });
});

describe("where to go after signing in", () => {
  it("goes to the link, the same each time it is asked", () => {
    const { data, storage } = memory(JSON.stringify(saved));
    expect([resumePath(storage, NOW), resumePath(storage, NOW)]).toEqual([`/p/${ID}`, `/p/${ID}`]);
    expect(data.size).toBe(1);
  });

  it("goes home once the link was opened, and the reminder stays", () => {
    const { storage } = memory(JSON.stringify(saved));
    markResumed(storage, OTHER);
    expect(resumePath(storage, NOW)).toBe(`/p/${ID}`);
    markResumed(storage, ID);
    expect(resumePath(storage, NOW)).toBe("/home");
    expect(readPendingLink(storage, NOW)).toEqual({ ...saved, resume: false });
  });

  it("goes home with nothing saved or past its time", () => {
    expect(resumePath(memory().storage, NOW)).toBe("/home");
    expect(resumePath(memory(JSON.stringify(saved)).storage, NOW + DAY)).toBe("/home");
  });

  it.each(BAD)("goes home with %s", (_, raw) => expect(resumePath(memory(raw).storage, NOW)).toBe("/home"));
});

describe("blocked or full storage never throws", () => {
  it.each([["blocked", blocked()], ["missing", null]])("%s", (_, storage) => {
    rememberLink(storage, saved);
    markResumed(storage, ID);
    forgetLink(storage);
    forgetLink(storage, ID);
    forgetUnlessResuming(storage);
    expect(readPendingLink(storage, NOW)).toBeNull();
    expect(resumePath(storage, NOW)).toBe("/home");
  });

  it("full: an older link doesn't take the new one's place", () => {
    const { storage } = memory(JSON.stringify({ ...saved, id: OTHER }));
    const full = { ...storage, setItem: () => { throw new DOMException("full", "QuotaExceededError"); } };
    rememberLink(full, saved);
    expect(resumePath(full, NOW)).toBe("/home");
  });
});

describe("a phone shared by two people", () => {
  it("the sign-in screen drops a reminder nobody asked to resume", () => {
    const { storage } = memory(JSON.stringify({ ...saved, resume: false }));
    forgetUnlessResuming(storage);
    expect(readPendingLink(storage, NOW)).toBeNull();
  });
  it("and keeps the one just asked for", () => {
    const { storage } = memory(JSON.stringify(saved));
    forgetUnlessResuming(storage);
    expect(resumePath(storage, NOW)).toBe(`/p/${ID}`);
  });
});

it("signs up, tops up and finds the reminder at home", () => {
  const { storage } = memory();
  // "Continuar con Ruma", the sign-in screen, then the country, each run twice.
  rememberLink(storage, saved);
  for (let i = 0; i < 2; i++) forgetUnlessResuming(storage);
  for (let i = 0; i < 2; i++) expect(resumePath(storage, NOW)).toBe(`/p/${ID}`);
  // The link opens; then "Agregar".
  for (let i = 0; i < 2; i++) markResumed(storage, ID);
  rememberLink(storage, { ...saved, resume: false });
  expect(resumePath(storage, NOW)).toBe("/home");
  expect(readPendingLink(storage, NOW + HOUR)?.id).toBe(ID);
  // The session ends and someone else reaches the sign-in screen.
  forgetUnlessResuming(storage);
  expect(readPendingLink(storage, NOW + HOUR)).toBeNull();
});

describe("with this phone's storage", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    vi.stubGlobal("window", { localStorage: memory(JSON.stringify(saved)).storage });
    return () => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      FLAGS.requestLinks = true;
    };
  });

  it("resumes the link", () => expect(afterSignIn()).toBe(`/p/${ID}`));
  it("goes home with the feature off, even if one was saved", () => {
    FLAGS.requestLinks = false;
    expect(afterSignIn()).toBe("/home");
  });
  it("goes home when the browser blocks storage", () => {
    vi.stubGlobal("window", { get localStorage() { throw new DOMException("denied", "SecurityError"); } });
    expect(afterSignIn()).toBe("/home");
  });
});

describe("what is saved from the open link", () => {
  const link: OpenLink = {
    status: "open", name: "Mario", units: "20000000", address: "0x1111111111111111111111111111111111111111" as Address,
    salt: `0x${"cd".repeat(32)}` as Hex, expiresAt: NOW + 7 * DAY, pending: false, serverNow: NOW,
  };
  const at = { now: NOW, clockOffset: 0, resume: true };

  it("lasts 24 hours, with nothing but what the link shows", () =>
    expect(pendingLinkFor(ID, link, at)).toEqual({ id: ID, name: "Mario", units: "20000000", until: NOW + DAY, resume: true }));
  it("or until the link expires, if sooner", () =>
    expect(pendingLinkFor(ID, { ...link, expiresAt: NOW + HOUR }, at).until).toBe(NOW + HOUR));
  it("by this phone's clock", () =>
    // The phone is 2 h ahead of the server.
    expect(pendingLinkFor(ID, { ...link, expiresAt: NOW + HOUR }, { ...at, clockOffset: -2 * HOUR }).until).toBe(NOW + 3 * HOUR));
  it("with the suggested amount", () =>
    expect(pendingLinkFor(ID, link, { ...at, resume: false, suggested: 12_100_000n })).toMatchObject({ resume: false, suggested: "12100000" }));
});

describe("what is missing now", () => {
  it("follows the balance, not what was saved", () =>
    expect(topUpFor(saved, 15_000_000n)).toEqual({ missing: 5_000_000n, suggested: 5_100_000n }));
  it("is nothing once the balance is enough", () => expect(topUpFor(saved, 20_000_000n)).toBeNull());
  it("falls back to what was saved when the balance can't be read", () =>
    expect(topUpFor(saved, null)).toEqual({ missing: 12_000_000n, suggested: 12_100_000n }));
  it("is unknown without either", () => expect(topUpFor({ ...saved, suggested: undefined }, null)).toBeNull());
});

describe("the balance covers the link but not its gas", () => {
  const units = 20_000_000n;
  const gasLink = (balance: bigint | null, needed: bigint): PendingLink => {
    const { gas, suggested } = gasTopUp(units, balance, needed);
    return { ...saved, gas: gas.toString(), suggested: suggested.toString() };
  };

  it("suggests the usual room for it, and nothing is missing for the link itself", () =>
    expect(topUpFor(gasLink(units, 30_000n), units)).toEqual({ missing: 0n, suggested: 100_000n }));
  it("suggests only the rest when part of it is there", () =>
    expect(topUpFor(gasLink(20_040_000n, 90_000n), 20_040_000n)).toEqual({ missing: 0n, suggested: 60_000n }));
  it("suggests more when the gas costs more than the room", () =>
    expect(topUpFor(gasLink(20_150_000n, 250_000n), 20_150_000n)).toEqual({ missing: 0n, suggested: 100_000n }));
  it("ends once the money arrives", () => expect(topUpFor(gasLink(units, 30_000n), 20_100_000n)).toBeNull());
  it("is a normal shortfall if the balance drops", () =>
    expect(topUpFor(gasLink(units, 30_000n), 15_000_000n)).toEqual({ missing: 5_000_000n, suggested: 5_100_000n }));
  it("uses what was saved when the balance can't be read", () =>
    expect(topUpFor(gasLink(units, 30_000n), null)).toEqual({ missing: 0n, suggested: 100_000n }));
  it("survives storage", () => {
    const { storage } = memory();
    const link = gasLink(null, 30_000n);
    rememberLink(storage, link);
    expect(readPendingLink(storage, NOW)).toEqual(link);
  });
});

describe("the suggested amount in local currency", () => {
  it("is the amount itself in dollars", () => expect(suggestedDraft(12_100_000n, 1, "USD")).toBe("12.10"));
  it("rounds up to the cent", () => {
    expect(suggestedDraft(12_100_001n, 1, "USD")).toBe("12.11");
    expect(suggestedDraft(12_100_000n, 3.7512, "PEN")).toBe("45.39");
  });
  it("has no cents where a unit is worth less than one", () => expect(suggestedDraft(12_100_000n, 3950.4, "COP")).toBe("47800"));

  it.each<[CurrencyCode, number]>([["USD", 1], ["USD", 1.0137], ["PEN", 3.7512], ["BRL", 5.4], ["VES", 190.37], ["ARS", 1035.33], ["COP", 3950.4], ["COP", 4123.456789]])(
    "never buys less than suggested, %s at %d",
    (currency, rate) => {
      for (let units = 10_000n; units <= 501_000_000n; units += 1_237_123n) {
        const local = toMoney(suggestedDraft(units, rate, currency), currency);
        expect(convert(local, 1 / rate, "USD").amount * 10_000n).toBeGreaterThanOrEqual(units);
        expect(Number(local.amount) / 100 / rate).toBeGreaterThanOrEqual(Number(units) / 1e6 - 1e-9);
      }
    },
  );

  it.each([0, -1, NaN, Infinity])("is empty at the rate %d", (rate) => expect(suggestedDraft(12_100_000n, rate, "USD")).toBe(""));
});
