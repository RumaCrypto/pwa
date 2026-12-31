export type ShareOutcome = "shared" | "cancelled" | "busy" | "blocked";
type Menu = (data: { url: string }) => Promise<void>;

/** Some browsers never answer; by then the menu is open and refuses a second one itself. */
const OPENING_MS = 2_000;

function outcomeOf(error: unknown): ShareOutcome {
  const name = (error as { name?: unknown } | null)?.name;
  if (name === "AbortError") return "cancelled";
  if (name === "InvalidStateError") return "busy";
  return "blocked";
}

/** One menu at a time. "blocked" means the person needs another way to share. */
export function createShare(menu: () => Menu | undefined): (url: string) => Promise<ShareOutcome> {
  let opening: symbol | null = null;
  return async (url) => {
    const open = menu();
    if (!open) return "blocked";
    if (opening) return "busy";
    const mine = (opening = Symbol());
    const release = () => {
      if (opening === mine) opening = null;
    };
    const timer = setTimeout(release, OPENING_MS);
    try {
      await open({ url });
      return "shared";
    } catch (error) {
      return outcomeOf(error);
    } finally {
      clearTimeout(timer);
      release();
    }
  };
}

export const canShare = () => typeof navigator !== "undefined" && typeof navigator.share === "function";

export const shareUrl = createShare(() => (canShare() ? (data) => navigator.share(data) : undefined));
