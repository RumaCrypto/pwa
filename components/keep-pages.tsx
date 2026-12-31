"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { keepPage } from "@/lib/offline-pages";

/**
 * Keeps the pages opened by tap for offline use, as the service worker only sees whole loads.
 * Serwist's own `cacheOnNavigation` skips the rules in sw.ts, so it would keep request links too.
 */
export function KeepPages() {
  const pathname = usePathname();
  useEffect(() => void keepPage(pathname).catch(() => {}), [pathname]);
  return null;
}
