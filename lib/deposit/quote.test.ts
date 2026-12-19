import { describe, expect, it, vi } from "vitest";
import { buildDepositQuote, localCurrencyForCountry } from "./quote";
import { fromNumber } from "@/lib/money/money";
import type { FeeConfig } from "@p2pdotme/sdk/orders";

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
