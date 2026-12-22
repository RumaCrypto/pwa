import { describe, expect, it } from "vitest";
import { usdcUnitsToMoney } from "./units";

describe("usdcUnitsToMoney", () => {
  it("rounds USDC units to the nearest cent", () => {
    expect(usdcUnitsToMoney(1_234_999n).amount).toBe(123n);
    expect(usdcUnitsToMoney(1_235_000n).amount).toBe(124n);
    expect(usdcUnitsToMoney(-1_235_000n).amount).toBe(-124n);
  });
});
