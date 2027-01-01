import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryLimiter } from "../intents/guard";
import { createLinkLimiters, linksDisabled, readLinkLimits } from "./limits";

const DEFAULTS = { open: 10, daily: 20, read: 30, ip: 600, attempt: 10, verify: 300, verifyIp: 100, create: 20, list: 60, cancel: 20 };
const linkId = (n: number) => `Uiz76cR6EAYKjFxn1L2${String(n).padStart(3, "0").replaceAll("0", "z")}`;

describe("readLinkLimits", () => {
  const warn = vi.spyOn(console, "warn");
  beforeEach(() => void warn.mockReset().mockImplementation(() => {}));
  afterEach(() => void warn.mockReset());

  it("uses the defaults when unset or blank", () => {
    expect(readLinkLimits({})).toEqual(DEFAULTS);
    expect(readLinkLimits({ REQUEST_LINKS_LIMITS: " " })).toEqual(DEFAULTS);
    expect(warn).not.toHaveBeenCalled();
  });

  it("changes only the limits it names", () => {
    expect(readLinkLimits({ REQUEST_LINKS_LIMITS: "open=3, verify=1000" })).toEqual({ ...DEFAULTS, open: 3, verify: 1000 });
    expect(warn).not.toHaveBeenCalled();
  });

  it.each(["read=0", "read=-1", "read=1.5", "read=many", "read=", "read", "reads=5", "toString=5"])("ignores %s and warns", (bad) => {
    expect(readLinkLimits({ REQUEST_LINKS_LIMITS: `${bad},daily=7` })).toEqual({ ...DEFAULTS, daily: 7 });
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("linksDisabled", () => {
  it("is off-switch friendly: any value but false or 0 disables", () => {
    for (const value of ["true", "1", "yes", "TRUE"]) expect(linksDisabled({ REQUEST_LINKS_DISABLED: value })).toBe(true);
    for (const value of [undefined, "", " ", "false", "False", "0"]) expect(linksDisabled({ REQUEST_LINKS_DISABLED: value })).toBe(false);
  });
});

describe("createLinkLimiters", () => {
  let now = 0;
  const build = async ({ limit, windowMs }: { limit: number; windowMs: number }) => createMemoryLimiter(limit, windowMs, () => now);

  it("lets one IP read many links, but not one link over and over", async () => {
    const { read } = await createLinkLimiters(DEFAULTS, build);
    for (let i = 0; i < 100; i++) expect(await read(linkId(i), "1.1.1.1")).toBe(true);
    for (let i = 1; i < 30; i++) expect(await read(linkId(0), "1.1.1.1")).toBe(true);
    expect(await read(linkId(0), "1.1.1.1")).toBe(false);
    expect(await read(linkId(0), "2.2.2.2")).toBe(true);
    now += 60_001;
    expect(await read(linkId(0), "1.1.1.1")).toBe(true);
  });

  it("caps an IP across links, malformed ids included", async () => {
    const { read } = await createLinkLimiters({ ...DEFAULTS, ip: 3 }, build);
    for (const id of [linkId(1), "nope", "nope"]) expect(await read(id, "1.1.1.1")).toBe(true);
    expect(await read(linkId(2), "1.1.1.1")).toBe(false);
  });

  it("never lets one IP use up the checks on Base", async () => {
    const limited = vi.fn();
    const { verify } = await createLinkLimiters(DEFAULTS, build, limited);
    let used = 0;
    for (let i = 0; i < 1_000; i++) if (await verify("1.1.1.1")) used++;
    expect(used).toBe(100);
    expect(limited).toHaveBeenLastCalledWith("verifyIp");
    // What it was refused didn't count towards the total.
    for (let i = 0; i < 100; i++) expect(await verify("2.2.2.2")).toBe(true);
    for (let i = 0; i < 100; i++) expect(await verify()).toBe(true);
    expect(await verify()).toBe(false);
  });

  it("tells which limit stopped a request, and nothing about who asked", async () => {
    const limited = vi.fn();
    const { read, attempt, verify } = await createLinkLimiters({ ...DEFAULTS, read: 1, ip: 2, attempt: 1, verify: 1 }, build, limited);
    for (let i = 0; i < 3; i++) await read(linkId(1), "1.1.1.1");
    for (let i = 0; i < 2; i++) await attempt("ana");
    for (let i = 0; i < 2; i++) await verify();
    expect(limited.mock.calls).toEqual([["read", linkId(1)], ["ip"], ["attempt"], ["verify"]]);
  });

  it("counts attempts per person and hour, and checks in total per minute", async () => {
    const { attempt, verify } = await createLinkLimiters({ ...DEFAULTS, attempt: 2, verify: 2 }, build);
    for (const expected of [true, true, false]) expect(await attempt("ana")).toBe(expected);
    expect(await attempt("bea")).toBe(true);
    for (const expected of [true, true, false]) expect(await verify()).toBe(expected);
    now += 60_001;
    expect(await verify()).toBe(true);
    expect(await attempt("ana")).toBe(false);
    now += 3_600_000;
    expect(await attempt("ana")).toBe(true);
  });
});
