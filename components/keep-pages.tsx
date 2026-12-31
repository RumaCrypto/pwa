"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

/**
 * Keeps the pages opened by tap for offline use, as the service worker only sees whole loads.
 * Serwist's own `cacheOnNavigation` skips the rules in sw.ts, so it would keep request links too.
 */
export function KeepPages() {
  const pathname = usePathname();
  useEffect(() => void keep(pathname).catch(() => {}), [pathname]);
  return null;
}

/** The service worker saves what passes through it, under sw.ts's rules. */
async function keep(path: string): Promise<void> {
  if (path.startsWith("/p/") || !navigator.serviceWorker?.controller || !navigator.onLine) return;
  const pages = await caches.open("others");
  if (!(await pages.match(path))) await fetch(path);
}
