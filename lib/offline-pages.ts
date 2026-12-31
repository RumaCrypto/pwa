/** Serwist's own name for where its rules keep pages; a test fails if it changes. */
export const PAGES_CACHE = "others";
/** Filled by earlier versions, maybe with request links. Nothing fills or reads it now. */
export const OLD_PAGES_CACHE = "pages";

const MAX_AGE_MS = 6 * 60 * 60 * 1_000;
/** When this visit renewed each page: a cache on the way may keep an old date on it. */
const renewed = new Map<string, number>();

/** From the last few hours, and from this version of the app: an older page asks for files that are gone. */
function isRecent(path: string, copy: Response): boolean {
  const savedAt = Math.max(Date.parse(copy.headers.get("date") ?? "") || 0, renewed.get(path) ?? 0);
  return savedAt > Math.max(Date.now() - MAX_AGE_MS, Number(process.env.NEXT_PUBLIC_BUILT_AT) || 0);
}

/** The service worker saves what passes through it, under sw.ts's rules. */
export async function keepPage(path: string): Promise<void> {
  if (path.startsWith("/p/") || !navigator.serviceWorker?.controller || !navigator.onLine) return;
  const pages = await caches.open(PAGES_CACHE);
  const copy = await pages.match(path);
  if (copy && isRecent(path, copy)) return;
  await fetch(path);
  renewed.set(path, Date.now());
}
