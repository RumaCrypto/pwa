import { describe, expect, it, vi } from "vitest";
import { buildDepositQuote, leftAfterFees, localCurrencyForCountry, usdcToBuy } from "./quote";
import { fromMinor, fromNumber } from "@/lib/money/money";

vi.mock("@/lib/fees/ramp-fee", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/fees/ramp-fee")>()),
  RAMP_FEE: { enabled: true, bps: 50, minCents: 10n, treasury: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" },
}));

describe("buildDepositQuote", () => {
  it("converts the local amount to USDC at the locked buy rate", () => {
    const quote = buildDepositQuote(fromNumber(1080, "BRL"), 5.4, "BR");

    expect(quote.local).toEqual(fromNumber(1080, "BRL"));
    expect(quote.usdc).toEqual(fromNumber(200, "USD"));
    expect(quote.fee).toEqual(fromNumber(1, "USD"));
    expect(quote.rate).toBe(5.4);
    expect(quote.country).toBe("BR");
  });

  it("receives nothing on a zero amount", () => {
    const quote = buildDepositQuote(fromNumber(0, "BRL"), 5.4, "BR");
    expect(quote.usdc.amount).toBe(0n);
    expect(quote.fee.amount).toBe(0n);
  });
});

describe("usdcToBuy", () => {
  const p2pFees = { smallOrderThreshold: 10_000_000n, smallOrderFixedFeeBuy: 50_000n, smallOrderFixedFeeSell: 0n, smallOrderFixedFeePay: 0n };

  it("adds what the fees take, so the needed amount is left", () => {
    expect(usdcToBuy(12_100_000n, null)).toBe(12_200_000n);
    expect(usdcToBuy(200_000_000n, null)).toBe(201_010_000n);
    // Here p2p.me's small-order fee replaces Ruma's minimum.
    expect(usdcToBuy(5_000_000n, p2pFees)).toBe(5_080_000n);
  });

  it.each([null, p2pFees])("never leaves less, at any amount", (fees) => {
    for (let needed = 10_000n; needed <= 501_000_000n; needed += 370_000n) {
      const usdc = usdcToBuy(needed, fees);
      const { fee } = buildDepositQuote(fromMinor(usdc / 10_000n, "USD"), 1, "EC", fees);
      const fixed = fees && usdc <= fees.smallOrderThreshold ? fees.smallOrderFixedFeeBuy : 0n;
      expect(usdc - fee.amount * 10_000n - fixed).toBeGreaterThanOrEqual(needed);
    }
  });

  it("says what stays of an amount, whatever it is", () => {
    expect(leftAfterFees(fromMinor(1_220n, "USD"), null)).toBe(12_100_000n);
    expect(leftAfterFees(fromMinor(20_101n, "USD"), null)).toBe(200_000_000n);
    expect(leftAfterFees(fromMinor(508n, "USD"), p2pFees)).toBe(5_000_000n);
  });

  it("rounds up to the cent", () => expect(usdcToBuy(12_100_001n, null)).toBe(12_210_000n));
});

describe("localCurrencyForCountry", () => {
  it("resolves the country's own currency", () => {
    expect(localCurrencyForCountry("BR")).toBe("BRL");
  });

  it("falls back to USD for an unmapped country", () => {
    expect(localCurrencyForCountry("ZZ")).toBe("USD");
  });
});
