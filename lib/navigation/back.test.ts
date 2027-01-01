import { readdirSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { goBack, parentPath } from "./back";

const pages = readdirSync("app", { recursive: true, encoding: "utf8" })
  .filter((file) => file === "page.tsx" || file.endsWith("/page.tsx"))
  .map((file) => `/${file.replace(/\/?page\.tsx$/, "")}`);

describe("parentPath", () => {
  it.each([
    ["/withdraw/bank/amount", "/withdraw/bank"],
    ["/withdraw/bank/review", "/withdraw/bank"],
    ["/withdraw/bank", "/withdraw"],
    ["/withdraw/price", "/withdraw"],
    ["/withdraw", "/home"],
    ["/withdraw/wallet/base", "/withdraw/wallet"],
    ["/withdraw/wallet/networks", "/withdraw/wallet"],
    ["/withdraw/wallet/networks/bsc", "/withdraw/wallet/networks"],
    ["/add-money/wallet/own/bsc/USDT/return", "/add-money/wallet"],
    ["/send/amount", "/send"],
    ["/pay/review", "/pay"],
    ["/limits/social", "/limits"],
    ["/onboarding/login", "/onboarding"],
    ["/legal/terms", "/"],
    ["/settings", "/home"],
  ])("%s goes to %s", (path, parent) => expect(parentPath(path)).toBe(parent));

  it.each([
    "/send/71234",
    "/pay/71234",
    "/add-money/bank/71234",
    "/withdraw/bank/71234",
    "/withdraw/wallet/0xabc",
    "/withdraw/wallet/track/0xabc",
    "/add-money/wallet/deposit/0xabc",
    "/add-money/wallet/own/track/0xabc",
    "/activity/0xabc",
  ])("%s goes home, not to an empty form", (path) => expect(parentPath(path)).toBe("/home"));

  it("leads every page to another one that exists and needs no id", () => {
    expect(pages.length).toBeGreaterThan(40);
    for (const page of pages.filter((path) => path !== "/home")) {
      const parent = parentPath(page);
      expect(pages, page).toContain(parent);
      expect(parent, page).not.toContain("[");
      expect(parent).not.toBe(page);
    }
  });
});

describe("goBack", () => {
  const router = { back: vi.fn(), replace: vi.fn() };
  const open = (browser: { length: number; canGoBack?: boolean }) => {
    const target = Object.assign(new EventTarget(), {
      history: { length: browser.length },
      ...(browser.canGoBack !== undefined && { navigation: { canGoBack: browser.canGoBack } }),
    });
    vi.stubGlobal("window", target);
    return target;
  };
  const tap = () => goBack(router, "/withdraw/bank/amount");

  beforeEach(() => {
    vi.useFakeTimers();
    router.back.mockReset();
    router.replace.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("goes back when a screen of Ruma is behind", () => {
    open({ length: 3, canGoBack: true });
    tap();
    vi.runAllTimers();
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it.each([
    ["nothing is behind", { length: 1, canGoBack: false }],
    ["only another site is behind", { length: 4, canGoBack: false }],
    ["nothing is behind, in an older browser", { length: 1 }],
  ])("goes to the parent when %s", (_case, browser) => {
    open(browser);
    tap();
    expect(router.back).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledExactlyOnceWith("/withdraw/bank");
  });

  it("goes to the parent in an older browser when going back does nothing", () => {
    open({ length: 3 });
    tap();
    expect(router.replace).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(router.replace).toHaveBeenCalledExactlyOnceWith("/withdraw/bank");
  });

  it.each(["popstate", "pagehide"])("stays where an older browser went back to, on %s", (event) => {
    const target = open({ length: 3 });
    tap();
    target.dispatchEvent(new Event(event));
    vi.runAllTimers();
    expect(router.replace).not.toHaveBeenCalled();
  });
});
