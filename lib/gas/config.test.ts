import { describe, expect, it } from "vitest";
import { readDripConfig } from "./config";

describe("readDripConfig", () => {
  it("sends US$0.10 per top-up, below 0.00003 ETH, 3 a day per user and US$10 a day overall by default", () => {
    expect(readDripConfig({})).toEqual({
      amountUsdCents: 10n,
      minBalanceWei: 30000000000000n,
      maxPerUserPerDay: 3,
      maxUsdCentsPerDay: 1000n,
    });
  });

  it("takes overrides from the environment", () => {
    const config = readDripConfig({ GAS_DRIP_AMOUNT_USD_CENTS: "25", GAS_DRIP_MAX_PER_USER_PER_DAY: "1" });
    expect(config.amountUsdCents).toBe(25n);
    expect(config.maxPerUserPerDay).toBe(1);
  });

  it("falls back to the defaults for values that are not positive integers", () => {
    expect(readDripConfig({ GAS_DRIP_AMOUNT_USD_CENTS: "abc", GAS_DRIP_MAX_PER_USER_PER_DAY: "0" })).toEqual(readDripConfig({}));
  });
});
