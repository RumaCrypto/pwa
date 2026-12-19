import { describe, expect, it, vi } from "vitest";
import { buildQuote } from "./quote";
import { fromNumber } from "@/lib/money/money";

vi.mock("@/lib/fees/ramp-fee", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/fees/ramp-fee")>()),
  RAMP_FEE: { enabled: true, bps: 50, minCents: 10n, treasury: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" },
}));

describe("buildQuote", () => {
  it("charges Ruma's fee on what is sold", () => {
    const quote = buildQuote(fromNumber(200, "USD"), 5.4, "BRL");

    expect(quote.send).toEqual(fromNumber(200, "USD"));
    expect(quote.fee).toEqual(fromNumber(1, "USD"));
    expect(quote.total).toEqual(fromNumber(201, "USD"));
    expect(quote.receive).toEqual(fromNumber(1080, "BRL"));
  });

  it("charges the fee on top, so the recipient still gets the full amount", () => {
    const quote = buildQuote(fromNumber(200, "USD"), 5.4, "BRL");
    expect(quote.receive.amount).toBe(fromNumber(200, "USD").amount * 54n / 10n);
  });

  it("rounds the fee up to the cent, never under the minimum", () => {
    // 0.5% of 33.33 is 0.16665
    expect(buildQuote(fromNumber(33.33, "USD"), 1, "USD").fee).toEqual(fromNumber(0.17, "USD"));
    expect(buildQuote(fromNumber(5, "USD"), 1, "USD").fee).toEqual(fromNumber(0.1, "USD"));
  });

  it("is free for a transfer to a Ruma contact", () => {
    const quote = buildQuote(fromNumber(200, "USD"), 1, "USD", { fee: "none" });
    expect(quote.fee.amount).toBe(0n);
    expect(quote.total).toEqual(fromNumber(200, "USD"));
  });

  it("takes no fee on a zero amount", () => {
    const quote = buildQuote(fromNumber(0, "USD"), 5.4, "BRL");
    expect(quote.fee.amount).toBe(0n);
    expect(quote.total.amount).toBe(0n);
  });
});
