import { describe, expect, it } from "vitest";
import { LEVEL_THRESHOLDS, MAX_LEVEL, MAX_RP, levelForRp, rpFromBuyLimit, mustVerifyToBuy } from "./limits";
import { fromNumber } from "@/lib/money/money";

describe("levelForRp", () => {
  it("is level 0 with no reputation", () => {
    expect(levelForRp(0)).toBe(0);
  });

  it("is level 1 with any reputation", () => {
    expect(levelForRp(1)).toBe(1);
    expect(levelForRp(LEVEL_THRESHOLDS[1] - 1)).toBe(1);
  });

  it("climbs one level at each threshold", () => {
    LEVEL_THRESHOLDS.forEach((threshold, index) => {
      expect(levelForRp(threshold)).toBe(index + 1);
    });
  });

  it("tops out at the max level", () => {
    expect(levelForRp(MAX_RP)).toBe(MAX_LEVEL);
    expect(levelForRp(MAX_RP * 10)).toBe(MAX_LEVEL);
  });
});

describe("rpFromBuyLimit", () => {
  it("divides the buy limit by the USDC granted per point", () => {
    expect(rpFromBuyLimit(600, 2)).toBe(300);
    expect(rpFromBuyLimit(0, 2)).toBe(0);
  });

  it("is zero for a missing or broken multiplier", () => {
    expect(rpFromBuyLimit(600, 0)).toBe(0);
    expect(rpFromBuyLimit(600, Number.NaN)).toBe(0);
  });
});

describe("mustVerifyToBuy", () => {
  const buy = (usdc: number) => ({ buy: fromNumber(usdc, "USD") });

  it("asks to verify when the limit was read and is 0", () => expect(mustVerifyToBuy(buy(0))).toBe(true));
  it("doesn't above 0, even by a cent", () => {
    expect(mustVerifyToBuy(buy(0.01))).toBe(false);
    expect(mustVerifyToBuy(buy(300))).toBe(false);
  });
  it("doesn't while loading or after a failed read: both have no limits", () => expect(mustVerifyToBuy(null)).toBe(false));
});
