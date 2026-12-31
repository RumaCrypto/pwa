/** Serwist's own name for where its rules keep pages; a test fails if it changes. */
export const PAGES_CACHE = "others";
/** Filled by earlier versions, maybe with request links. Nothing fills or reads it now. */
export const OLD_PAGES_CACHE = "pages";

/** The service worker saves what passes through it, under sw.ts's rules. */
export async function keepPage(path: string): Promise<void> {
  if (path.startsWith("/p/") || !navigator.serviceWorker?.controller || !navigator.onLine) return;
  const pages = await caches.open(PAGES_CACHE);
  if (!(await pages.match(path))) await fetch(path);
}
