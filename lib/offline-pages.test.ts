import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepPage, PAGES_CACHE } from "./offline-pages";

type Rule = { matcher: RegExp | ((options: object) => unknown); method?: string; handler: { cacheName?: string } };

describe("PAGES_CACHE", () => {
  afterEach(() => void vi.unstubAllEnvs());

  it("is where Serwist's rules keep a page fetched by the app", async () => {
    vi.stubEnv("NODE_ENV", "production"); // Serwist caches nothing otherwise.
    const { defaultCache } = (await import("@serwist/next/worker")) as unknown as { defaultCache: Rule[] };
    const url = new URL("https://ruma.example/activity");
    const options = { url, sameOrigin: true, request: new Request(url) };
    const rule = defaultCache.find(({ matcher }) => (matcher instanceof RegExp ? matcher.test(url.href) : matcher(options)));
    expect(rule?.handler.cacheName).toBe(PAGES_CACHE);
  });
});

describe("keepPage", () => {
  const fetcher = vi.fn(async () => new Response());
  const match = vi.fn(async (): Promise<Response | undefined> => undefined);
  const open = vi.fn(async () => ({ match }));
  const browser = ({ controller = {} as object | null, onLine = true } = {}) =>
    vi.stubGlobal("navigator", { serviceWorker: { controller }, onLine });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", fetcher);
    vi.stubGlobal("caches", { open });
    browser();
  });
  afterEach(() => void vi.unstubAllGlobals());

  it("asks for a page that isn't kept yet", async () => {
    await keepPage("/activity");
    expect(open).toHaveBeenCalledWith(PAGES_CACHE);
    expect(fetcher).toHaveBeenCalledWith("/activity");
  });

  it("leaves a kept page alone", async () => {
    match.mockResolvedValueOnce(new Response());
    await keepPage("/activity");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("never asks for a request link", async () => {
    await keepPage("/p/Uiz76cR6EAYKjFxn1L2UM4");
    expect(open).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([{ controller: null }, { onLine: false }])("does nothing without a service worker or a connection: %j", async (state) => {
    browser(state);
    await keepPage("/activity");
    expect(fetcher).not.toHaveBeenCalled();
  });
});
