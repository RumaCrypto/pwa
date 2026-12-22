import { describe, expect, it } from "vitest";
import { formatUsdcExact, usdcUnitsToCurrency, usdcUnitsToMoney } from "./units";

describe("usdcUnitsToMoney", () => {
  it("rounds USDC units to the nearest cent", () => {
    expect(usdcUnitsToMoney(1_234_999n).amount).toBe(123n);
    expect(usdcUnitsToMoney(1_235_000n).amount).toBe(124n);
    expect(usdcUnitsToMoney(-1_235_000n).amount).toBe(-124n);
  });
});

describe("usdcUnitsToCurrency", () => {
  it("converts before rounding, keeping sub-cent dollars", () => {
    // $1.1745 at 5.64 is R$6.6242; rounding to $1.17 first would give R$6.60.
    expect(usdcUnitsToCurrency(1_174_500n, 5.64, "BRL").amount).toBe(662n);
    expect(usdcUnitsToCurrency(-1_174_500n, 5.64, "BRL").amount).toBe(-662n);
  });
});

describe("formatUsdcExact", () => {
  it("keeps all six decimals, exactly", () => {
    expect(formatUsdcExact(397_033n, "es-CO")).toBe("0,397033");
    expect(formatUsdcExact(-154_700n, "en-US")).toBe("-0.154700");
    expect(formatUsdcExact(1_234_500_000n, "es-CO")).toBe("1.234,500000");
    expect(formatUsdcExact(0n, "pt-BR")).toBe("0,000000");
  });
});
