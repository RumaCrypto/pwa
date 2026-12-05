import { describe, expect, it } from "vitest";
import {
  CARD_BACKGROUNDS,
  SEASONAL,
  cardBackgroundFor,
  inWindow,
  seasonalBackground,
  storedCardBackground,
} from "./card-backgrounds";

const day = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12);

describe("inWindow", () => {
  it("repeats a month-day window every year, across New Year too", () => {
    const christmas = { from: "12-01", to: "01-06" };
    expect(inWindow(christmas, day(2027, 12, 1))).toBe(true);
    expect(inWindow(christmas, day(2028, 1, 6))).toBe(true);
    expect(inWindow(christmas, day(2028, 1, 7))).toBe(false);
    expect(inWindow(christmas, day(2027, 11, 30))).toBe(false);
  });

  it("matches a dated window only in its year", () => {
    const launch = { from: "2026-12-12", to: "2026-12-12" };
    expect(inWindow(launch, day(2026, 12, 12))).toBe(true);
    expect(inWindow(launch, day(2026, 12, 13))).toBe(false);
    expect(inWindow(launch, day(2027, 12, 12))).toBe(false);
  });
});

describe("seasonalBackground", () => {
  it("shows the launch image only on launch day, and Christmas around it", () => {
    expect(seasonalBackground(day(2026, 12, 12))?.id).toBe("launch");
    expect(seasonalBackground(day(2026, 12, 11))?.id).toBe("christmas");
    expect(seasonalBackground(day(2026, 12, 13))?.id).toBe("christmas");
    expect(seasonalBackground(day(2027, 3, 1))).toBeNull();
  });

  it("never shows a season that has no dates yet", () => {
    expect(SEASONAL.find((s) => s.id === "anniversary")?.window).toBeUndefined();
    expect(seasonalBackground(day(2027, 1, 1), [{ id: "x", image: "/x.png" }])).toBeNull();
  });
});

describe("cardBackgroundFor", () => {
  it("keeps the user's own pick, even during a season", () => {
    expect(cardBackgroundFor("plain", day(2026, 12, 12))).toBe(CARD_BACKGROUNDS.plain);
  });

  it("shows the season to users who never picked, then the default", () => {
    expect(cardBackgroundFor(null, day(2026, 12, 12)).id).toBe("launch");
    expect(cardBackgroundFor(null, day(2027, 3, 1))).toBe(CARD_BACKGROUNDS.bills);
  });
});

describe("storedCardBackground", () => {
  it("accepts only known backgrounds", () => {
    expect(storedCardBackground("waves")).toBe("waves");
    expect(storedCardBackground("christmas")).toBeNull();
    expect(storedCardBackground("toString")).toBeNull();
    expect(storedCardBackground(null)).toBeNull();
  });
});
