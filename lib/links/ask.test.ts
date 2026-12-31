import { describe, expect, it, vi } from "vitest";
import type { Address, Hex } from "viem";
import { amountFromQuery, askErrorKey, askUnits, closedLink, keepDraft, mayChange, sortOwnLinks } from "./ask";
import type { OwnLink } from "./handler";
import type { PublicLink } from "./rules";

const MARIO = "0x1111111111111111111111111111111111111111" as Address;
const OTHER = "0x2222222222222222222222222222222222222222" as Address;

describe("amountFromQuery", () => {
  it.each(["1", "20", "20.5", "20.05", "500", "999.99"])("takes %s", (raw) => expect(amountFromQuery(raw)).toBe(raw));
  it.each([null, "", "20.", ".5", "20,05", "20.055", "1000", "-5", "2e2", "20 ", "20\n", "٢"])("ignores %j", (raw) =>
    expect(amountFromQuery(raw)).toBe(""),
  );
});

describe("askUnits", () => {
  it.each([
    ["1", 1_000_000n],
    ["20.05", 20_050_000n],
    ["20.", 20_000_000n],
    ["20.5", 20_500_000n],
    ["500", 500_000_000n],
  ])("reads %s exactly", (draft, units) => expect(askUnits(draft)).toEqual({ ok: true, units }));

  it.each([
    ["", "empty"],
    ["0.", "empty"],
    ["0.00", "empty"],
    ["0.99", "low"],
    ["500.01", "high"],
    ["999999999.99", "high"],
  ])("refuses %j as %s", (draft, reason) => expect(askUnits(draft)).toEqual({ ok: false, reason }));
});

describe("keepDraft", () => {
  const input = { address: MARIO, units: 20_000_000n, name: "Mario" };
  const first = keepDraft(null, input);

  it("keeps the draft, salt included, while nothing changes", () => {
    expect(keepDraft(first, { ...input })).toBe(first);
    expect(keepDraft(first, { ...input, name: " Mario " })).toBe(first);
  });

  it.each([
    ["amount", { units: 21_000_000n }],
    ["name", { name: "Ana" }],
    ["account", { address: OTHER }],
  ])("starts another when the %s changes", (_, change) => {
    const next = keepDraft(first, { ...input, ...change });
    expect(next.id).not.toBe(first.id);
    expect(next.fields.salt).not.toBe(first.fields.salt);
  });

  it("starts another once its link is no longer open", () => {
    const listed = (status: string) => [{ id: first.id, status }] as OwnLink[];
    expect(keepDraft(first, input, listed("open"))).toBe(first);
    expect(keepDraft(first, input, listed("completed")).id).not.toBe(first.id);
    expect(keepDraft(first, input, listed("cancelled")).id).not.toBe(first.id);
  });
});

describe("askErrorKey", () => {
  it.each([
    ["network", "links.error.network"],
    ["signed-out", "links.error.signedOut"],
    ["open-limit", "links.error.openLimit"],
    ["daily-limit", "links.error.dailyLimit"],
    ["rate-limited", "links.error.rateLimited"],
    ["disabled", "links.error.disabled"],
    ["blocked", "links.error.blocked"],
    ["name-not-allowed", "links.name.notAllowed"],
    ["not-your-wallet", "links.error.notYourWallet"],
    ["tampered", "links.tampered"],
    ["unavailable", "links.error.create"],
    ["constructor", "links.error.create"],
  ])("explains %s", (code, key) => expect(askErrorKey(code)).toBe(key));
});

describe("closedLink", () => {
  const link = (status: string, pending = false) => ({ status, pending }) as unknown as PublicLink;
  const api = (read: () => Promise<PublicLink>, verify = vi.fn(async () => link("completed"))) => ({ read: vi.fn(read), verify });

  it("says nothing while the link is open", async () => {
    const it = api(async () => link("open"));
    expect(await closedLink(it, "id")).toBeNull();
    expect(it.verify).not.toHaveBeenCalled();
  });

  it.each(["completed", "expired", "cancelled", "blocked"])("returns a link that is %s", async (status) => {
    expect(await closedLink(api(async () => link(status)), "id")).toEqual(link(status));
  });

  it("changes nothing when the link can't be read", async () => {
    expect(await closedLink(api(async () => Promise.reject(new Error("offline"))), "id")).toBeNull();
  });

  it("checks a pending transfer, which may have completed it", async () => {
    const it = api(async () => link("open", true));
    expect(await closedLink(it, "id")).toEqual(link("completed"));
    expect(it.verify).toHaveBeenCalledWith("id");
  });

  it("keeps what it read when the transfer can't be checked", async () => {
    const failing = vi.fn(async () => Promise.reject(new Error("offline")));
    expect(await closedLink(api(async () => link("open", true), failing), "id")).toBeNull();
    expect(await closedLink(api(async () => link("expired", true), failing), "id")).toEqual(link("expired", true));
  });
});

describe("mayChange", () => {
  const link = (status: string, pending = false) => ({ id: "a", status, pending }) as unknown as OwnLink;
  it("is true while something can still happen to a link, or the list is unknown", () => {
    expect(mayChange(null)).toBe(true);
    expect(mayChange([link("completed"), link("open")])).toBe(true);
    expect(mayChange([link("cancelled", true)])).toBe(true);
  });
  it("is false when all is settled", () => {
    expect(mayChange([])).toBe(false);
    expect(mayChange([link("completed"), link("expired")])).toBe(false);
  });
});

describe("sortOwnLinks", () => {
  it("puts open links first, then the newest, without changing the list", () => {
    const link = (id: string, status: string, createdAt: number) => ({ id, status, createdAt, salt: "0x" as Hex }) as unknown as OwnLink;
    const links = [link("a", "completed", 9), link("b", "open", 1), link("c", "expired", 10), link("d", "open", 5)];
    expect(sortOwnLinks(links).map((each) => each.id)).toEqual(["d", "b", "c", "a"]);
    expect(links[0].id).toBe("a");
  });
});
