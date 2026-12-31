// @ts-check
import withSerwistInit from "@serwist/next";
import { spawnSync } from "node:child_process";

// Using `git rev-parse HEAD` might not the most efficient
// way of determining a revision. You may prefer to use
// the hashes of every extra file you precache.
const revision = spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf-8" }).stdout ?? crypto.randomUUID();

const withSerwist = withSerwistInit({
  // A SW in `next dev` serves stale precached pages/RSC payloads across HMR
  // rebuilds, which makes Next hard-reload forever.
  disable: process.env.NODE_ENV === "development",
  // It would keep request links too: see components/keep-pages.tsx.
  cacheOnNavigation: false,
  swSrc: "app/sw.ts",
  swDest: "public/sw.js",
  additionalPrecacheEntries: [{ url: "/~offline", revision }],
});

/** @type {import("next").NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Tells which offline copies are from before a deploy: see lib/offline-pages.ts.
  env: { NEXT_PUBLIC_BUILT_AT: String(Date.now()) },
  // A request link's URL is all it takes to open it: keep it out of referrers and search engines.
  headers: async () => [
    {
      source: "/p/:path*",
      headers: [
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "X-Robots-Tag", value: "noindex" },
      ],
    },
  ],
};

export default withSerwist(nextConfig);
