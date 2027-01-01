/** Screens that open on their own, without an earlier step or an id. */
const SCREENS = [
  "/add-money",
  "/add-money/bank",
  "/add-money/wallet",
  "/add-money/wallet/networks",
  "/limits",
  "/onboarding",
  "/pay",
  "/send",
  "/withdraw",
  "/withdraw/bank",
  "/withdraw/wallet",
  "/withdraw/wallet/networks",
];

/** An order's or a transfer's own screen: what is above it is the form to start another one. */
const ORDER =
  /^\/(send|pay|add-money\/bank|withdraw\/bank|withdraw\/wallet)\/(?!(amount|review|base|networks)$)[^/]+$|\/(track|deposit)\/[^/]+$/;

/** Where "Back" goes when no screen is behind: the closest one above that opens on its own, or home. */
export function parentPath(pathname: string): string {
  if (pathname.startsWith("/legal/")) return "/"; // Also read signed out.
  if (ORDER.test(pathname)) return "/home";
  const parts = pathname.split("/");
  while (parts.length > 2) {
    parts.pop();
    const path = parts.join("/");
    if (SCREENS.includes(path)) return path;
  }
  return "/home";
}

/** How long to wait for an older browser to start going back. */
const BACK_MS = 400;

interface Router {
  back: () => void;
  replace: (path: string) => void;
}

/** Goes back, or to the parent screen when none of Ruma is behind, as after the system reloads the app. */
export function goBack(router: Router, pathname: string): void {
  const toParent = () => router.replace(parentPath(pathname));
  const { navigation } = window as { navigation?: { canGoBack: boolean } };
  if (navigation ? !navigation.canGoBack : window.history.length <= 1) return toParent();

  router.back();
  if (navigation) return;

  // Older iPhones can't tell whether a screen is behind, so see if anything moves.
  const stop = () => {
    clearTimeout(timer);
    window.removeEventListener("popstate", stop);
    window.removeEventListener("pagehide", stop);
  };
  const timer = setTimeout(() => {
    stop();
    toParent();
  }, BACK_MS);
  window.addEventListener("popstate", stop);
  window.addEventListener("pagehide", stop);
}
