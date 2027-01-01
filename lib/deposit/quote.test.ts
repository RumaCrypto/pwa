import { describe, expect, it, vi } from "vitest";
import { buildDepositQuote, leftAfterFees, localCurrencyForCountry, usdcToBuy } from "./quote";
import { fromMinor, fromNumber } from "@/lib/money/money";
import type { FeeConfig } from "@p2pdotme/sdk/orders";
import { suggestedDraft } from "@/lib/links/pending-link";
import { toMoney } from "@/lib/money/amount-input";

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
      // Paid at a rate of 1, as the add money screen does with the suggestion.
      const quote = buildDepositQuote(fromMinor(usdc / 10_000n, "USD"), 1, "EC", fees);
      expect(leftAfterFees(quote)).toBeGreaterThanOrEqual(needed);
    }
  });

  it("says what stays of an amount, whatever it is", () => {
    const left = (cents: bigint, fees: typeof p2pFees | null) => leftAfterFees(buildDepositQuote(fromMinor(cents, "USD"), 1, "EC", fees as FeeConfig | null));
    expect(left(1_220n, null)).toBe(12_100_000n);
    expect(left(20_101n, null)).toBe(200_000_000n);
    expect(left(508n, p2pFees)).toBe(5_000_000n);
  });

  it.each([["PEN", 3.7512], ["BRL", 5.93], ["COP", 3467.95]] as const)("the amount suggested for a link covers it, in %s", (currency, rate) => {
    for (const fees of [null, p2pFees as FeeConfig]) {
      for (let needed = 500_000n; needed <= 30_000_000n; needed += 370_000n) {
        const local = toMoney(suggestedDraft(usdcToBuy(needed, fees), rate, currency), currency);
        expect(leftAfterFees(buildDepositQuote(local, rate, "BR", fees))).toBeGreaterThanOrEqual(needed);
      }
    }
  });

  it("takes p2p.me's fee once from a suggested amount", () => {
    const quote = buildDepositQuote(fromMinor(usdcToBuy(5_000_000n, p2pFees as FeeConfig) / 10_000n, "USD"), 1, "EC", p2pFees as FeeConfig);
    // 5.08 paid: 0.05 to p2p.me, 0.03 to Ruma.
    expect(quote.usdcUnits).toBe(5_030_000n);
    expect(leftAfterFees(quote)).toBe(5_000_000n);
  });

  it("rounds up to the cent", () => expect(usdcToBuy(12_100_001n, null)).toBe(12_210_000n));
});

describe("p2p.me's small-order fee", () => {
  const fees = { smallOrderThreshold: 10_000_000n, smallOrderFixedFeeBuy: 50_000n, smallOrderFixedFeeSell: 0n, smallOrderFixedFeePay: 0n } as FeeConfig;
  /** What p2p.me asks the buyer to send for an order, in cents. */
  const due = (units: bigint, rate: bigint, fee: bigint) => ((units + fee) * rate + 5_000_000_000n) / 10_000_000_000n;

  it("comes out of the USDC, so the total to pay is what was typed", () => {
    const quote = buildDepositQuote(fromNumber(50, "BRL"), 5.88, "BR", fees);
    expect(quote.orderFee).toEqual(fromNumber(0.05, "USD"));
    expect(quote.usdc).toEqual(fromNumber(8.45, "USD"));
    expect(due(quote.usdcUnits, 5_880_000n, 50_000n)).toBe(5000n);
  });

  it("does not apply above the threshold", () => {
    const quote = buildDepositQuote(fromNumber(100, "BRL"), 5.88, "BR", fees);
    expect(quote.orderFee?.amount).toBe(0n);
    expect(due(quote.usdcUnits, 5_880_000n, 0n)).toBe(10_000n);
  });

  it("orders nothing when the amount does not cover it", () => {
    expect(buildDepositQuote(fromNumber(0.2, "BRL"), 5.88, "BR", fees).usdcUnits).toBe(0n);
  });
});

describe("localCurrencyForCountry", () => {
  it("resolves the country's own currency", () => {
    expect(localCurrencyForCountry("BR")).toBe("BRL");
  });

  it("falls back to USD for an unmapped country", () => {
    expect(localCurrencyForCountry("ZZ")).toBe("USD");
  });
});
