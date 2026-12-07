import { describe, expect, it, vi } from "vitest";
import { buildPayQuote } from "./quote";
import { fromNumber } from "@/lib/money/money";

vi.mock("@/lib/fees/ramp-fee", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/fees/ramp-fee")>()),
  RAMP_FEE: { enabled: true, bps: 50, minCents: 10n, treasury: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" },
}));

describe("buildPayQuote", () => {
  it("converts the local amount to pay into USDC at the given rate", () => {
    // 1 USDC = 5.4 BRL, so paying R$108 costs 20 USDC.
    const quote = buildPayQuote(fromNumber(108, "BRL"), 5.4, "BR");

    expect(quote.local).toEqual(fromNumber(108, "BRL"));
    expect(quote.usdc).toEqual(fromNumber(20, "USD"));
    expect(quote.fee).toEqual(fromNumber(0.1, "USD"));
    expect(quote.total).toEqual(fromNumber(20.1, "USD"));
    expect(quote.country).toBe("BR");
  });

  it("takes no fee on a zero amount", () => {
    const quote = buildPayQuote(fromNumber(0, "BRL"), 5.4, "BR");
    expect(quote.fee.amount).toBe(0n);
    expect(quote.total.amount).toBe(0n);
  });

  it("charges Ruma's rate above the minimum", () => {
    // R$1080 is 200 USDC; 0.5% of it is 1.
    expect(buildPayQuote(fromNumber(1080, "BRL"), 5.4, "BR").fee).toEqual(fromNumber(1, "USD"));
  });
});
