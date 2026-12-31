import { defaultCache } from "@serwist/next/worker";
import type { PrecacheEntry, SerwistGlobalConfig } from "serwist";
import { NetworkOnly, Serwist } from "serwist";
import { OLD_PAGES_CACHE } from "@/lib/offline-pages";

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    // Change this attribute's name to your `injectionPoint`.
    // `injectionPoint` is an InjectManifest option.
    // See https://serwist.pages.dev/docs/build/configuring
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: [
    // Deposit quotes and statuses are live and per user: a cached answer would
    // show a stale status or hand out an address that already expired. Listed
    // before defaultCache because the first matching rule wins.
    {
      matcher: ({ sameOrigin, url }) => sameOrigin && url.pathname.startsWith("/api/intents/"),
      handler: new NetworkOnly(),
    },
    // A request link's state is live: an old copy could offer a link that is already closed.
    {
      matcher: ({ sameOrigin, url }) => sameOrigin && /^\/(p|api\/links)(\/|$)/.test(url.pathname),
      handler: new NetworkOnly(),
    },
    ...defaultCache,
  ],
  fallbacks: {
    entries: [
      {
        url: "/~offline",
        matcher({ request }) {
          return request.destination === "document";
        },
      },
    ],
  },
});

self.addEventListener("activate", (event) => event.waitUntil(caches.delete(OLD_PAGES_CACHE)));
serwist.addEventListeners();
