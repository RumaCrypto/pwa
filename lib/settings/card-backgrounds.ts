/**
 * Backgrounds for the home balance card. Users pick one of the `choosable`
 * ones in Settings; a seasonal one shows on its dates only to users who
 * never picked. To add a season: put the image in public/card-bg/ and add an
 * entry to SEASONAL below.
 */

export type CardBackgroundId = "bills" | "gradient" | "waves" | "plain";

export interface CardBackground {
  id: string;
  /** CSS `background` drawn over the card's dark base colour. */
  css: string;
}

/**
 * A date range in the user's local time, both ends included. "MM-DD" repeats
 * every year (and may wrap past New Year); "YYYY-MM-DD" happens once.
 */
export interface DateWindow {
  from: string;
  to: string;
}

export interface SeasonalBackground {
  id: string;
  /** Public path. Shown under a dark fade on the balance side so the amount stays readable. */
  image: string;
  /** No window: ready to ship, never shown until it gets dates. */
  window?: DateWindow;
}

const WAVES =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='40'%3E%3Cpath d='M0 20c20-14 40-14 60 0s40 14 60 0' fill='none' stroke='%23ffffff' stroke-opacity='.12' stroke-width='2'/%3E%3C/svg%3E\")";

export const CARD_BACKGROUNDS: Record<CardBackgroundId, CardBackground> = {
  bills: { id: "bills", css: "url(/RumaBalanceCardBg.png) center / cover no-repeat" },
  gradient: { id: "gradient", css: "radial-gradient(120% 140% at 100% 0%, #3d7bff 0%, #0057ff 35%, #0a1f5c 80%)" },
  waves: { id: "waves", css: `${WAVES} 0 0 / 120px 40px, linear-gradient(160deg, #0a1f5c, #12307f)` },
  plain: { id: "plain", css: "none" },
};

export const DEFAULT_CARD_BACKGROUND: CardBackgroundId = "bills";

/** First match wins, so a one-off day goes before the season it falls in. */
export const SEASONAL: SeasonalBackground[] = [
  { id: "launch", image: "/card-bg/launch.png", window: { from: "2026-12-12", to: "2026-12-12" } },
  { id: "christmas", image: "/card-bg/christmas.png", window: { from: "12-01", to: "01-06" } },
  { id: "anniversary", image: "/card-bg/anniversary.png" },
];

const SEASONAL_FADE = "linear-gradient(100deg, #0a1f5c 30%, rgba(10,31,92,.55) 60%, rgba(10,31,92,0) 100%)";

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** Whether `now` (local time) falls in `window`. */
export function inWindow(window: DateWindow, now: Date): boolean {
  const monthDay = `${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  if (window.from.length === 10) {
    const day = `${now.getFullYear()}-${monthDay}`;
    return window.from <= day && day <= window.to;
  }
  return window.from <= window.to
    ? window.from <= monthDay && monthDay <= window.to
    : monthDay >= window.from || monthDay <= window.to;
}

export function seasonalBackground(now: Date, seasons: readonly SeasonalBackground[] = SEASONAL): CardBackground | null {
  const season = seasons.find((s) => s.window && inWindow(s.window, now));
  return season ? { id: season.id, css: `${SEASONAL_FADE}, url(${season.image}) center / cover no-repeat` } : null;
}

/** What was stored, or null when nothing valid was. */
export function storedCardBackground(stored: string | null): CardBackgroundId | null {
  return stored !== null && Object.hasOwn(CARD_BACKGROUNDS, stored) ? (stored as CardBackgroundId) : null;
}

/** The user's own pick; without one, today's season; else the default. */
export function cardBackgroundFor(
  choice: CardBackgroundId | null,
  now: Date,
  seasons: readonly SeasonalBackground[] = SEASONAL,
): CardBackground {
  if (choice) return CARD_BACKGROUNDS[choice];
  return seasonalBackground(now, seasons) ?? CARD_BACKGROUNDS[DEFAULT_CARD_BACKGROUND];
}

export function cardBackgroundKey(userId: string): string {
  return `ruma-card-background:${userId}`;
}
