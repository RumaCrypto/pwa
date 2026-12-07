import { describe, expect, it, vi } from "vitest";
import { buildQuote, isExpired, secondsLeft, LOCK_MS } from "./quote";
import { fromNumber } from "@/lib/money/money";

vi.mock("@/lib/fees/ramp-fee", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/fees/ramp-fee")>()),
  RAMP_FEE: { enabled: true, bps: 50, minCents: 10n, treasury: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" },
}));

const AT = new Date("2026-09-12T12:00:00Z");

describe("buildQuote", () => {
  it("charges Ruma's fee on what is sold", () => {
    const quote = buildQuote(fromNumber(200, "USD"), 5.4, "BRL", AT);

    expect(quote.send).toEqual(fromNumber(200, "USD"));
    expect(quote.fee).toEqual(fromNumber(1, "USD"));
    expect(quote.total).toEqual(fromNumber(201, "USD"));
    expect(quote.receive).toEqual(fromNumber(1080, "BRL"));
  });

  it("charges the fee on top, so the recipient still gets the full amount", () => {
    const quote = buildQuote(fromNumber(200, "USD"), 5.4, "BRL", AT);
    expect(quote.receive.amount).toBe(fromNumber(200, "USD").amount * 54n / 10n);
  });

  it("rounds the fee up to the cent, never under the minimum", () => {
    // 0.5% of 33.33 is 0.16665
    expect(buildQuote(fromNumber(33.33, "USD"), 1, "USD", AT).fee).toEqual(fromNumber(0.17, "USD"));
    expect(buildQuote(fromNumber(5, "USD"), 1, "USD", AT).fee).toEqual(fromNumber(0.1, "USD"));
  });

  it("is free for a transfer to a Ruma contact", () => {
    const quote = buildQuote(fromNumber(200, "USD"), 1, "USD", AT, { fee: "none" });
    expect(quote.fee.amount).toBe(0n);
    expect(quote.total).toEqual(fromNumber(200, "USD"));
  });

  it("takes no fee on a zero amount", () => {
    const quote = buildQuote(fromNumber(0, "USD"), 5.4, "BRL", AT);
    expect(quote.fee.amount).toBe(0n);
    expect(quote.total.amount).toBe(0n);
  });

  it("locks the rate for fifteen minutes", () => {
    const quote = buildQuote(fromNumber(200, "USD"), 5.4, "BRL", AT);
    expect(quote.expiresAt.getTime()).toBe(AT.getTime() + LOCK_MS);
    expect(LOCK_MS).toBe(15 * 60_000);
  });
});

describe("expiry", () => {
  const quote = buildQuote(fromNumber(200, "USD"), 5.4, "BRL", AT);

  it("is live inside the window and dead after it", () => {
    expect(isExpired(quote, new Date(AT.getTime() + LOCK_MS - 1))).toBe(false);
    expect(isExpired(quote, new Date(AT.getTime() + LOCK_MS))).toBe(true);
  });

  it("counts down, never below zero", () => {
    expect(secondsLeft(quote, AT)).toBe(900);
    expect(secondsLeft(quote, new Date(AT.getTime() + 60_000))).toBe(840);
    expect(secondsLeft(quote, new Date(AT.getTime() + LOCK_MS + 99_000))).toBe(0);
  });
});
