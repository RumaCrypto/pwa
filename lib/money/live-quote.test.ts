import { describe, expect, it } from "vitest";
import { buildQuote } from "@/lib/send/quote";
import { buildDepositQuote } from "@/lib/deposit/quote";
import { buildPayQuote } from "@/lib/pay/quote";
import { fromMinor, fromNumber } from "./money";
import { fiatLimit, isPriceRejection, repriceSell, settledOr, worsens } from "./live-quote";

describe("fiatLimit", () => {
  it("is the least a sale may pay, at the price shown", () => {
    // 199.51 USDC at 1.01 is 201.5051; half a cent of slack.
    expect(fiatLimit(199_510_000n, 1.01, "min")).toBe(201_500_100n);
  });

  it("is the most a purchase may cost", () => {
    expect(fiatLimit(5_000_000n, 5.88, "max")).toBe(29_405_000n);
  });

  it("rejects the next price step down but never the price shown", () => {
    const limit = fiatLimit(199_510_000n, 1.01, "min");
    expect((199_510_000n * 1_010_000n) / 1_000_000n >= limit).toBe(true);
    expect((199_510_000n * 1_000_000n) / 1_000_000n >= limit).toBe(false);
  });

  it("is never 0, which p2p.me reads as no limit", () => {
    expect(fiatLimit(1_000n, 1, "min")).toBe(1n);
  });
});

describe("worsens", () => {
  const usd = (n: number) => fromNumber(n, "USD");

  it("compares what the user gets or pays, not the rate", () => {
    const sell = (rate: number) => buildQuote(usd(199.51), rate, "USD");
    expect(worsens.sell(repriceSell(sell(1.01), 1), sell(1.01))).toBe(true);
    expect(worsens.sell(repriceSell(sell(1), 1.01), sell(1))).toBe(false);
    expect(worsens.sell(repriceSell(sell(1), 1.000001), sell(1))).toBe(false);
  });

  it("is a higher total for a QR payment", () => {
    const pay = (rate: number) => buildPayQuote(fromNumber(100, "BRL"), rate, "BR");
    expect(worsens.pay(pay(5.7), pay(5.73))).toBe(true);
    expect(worsens.pay(pay(5.8), pay(5.73))).toBe(false);
  });

  it("is less USDC for a purchase", () => {
    const buy = (rate: number) => buildDepositQuote(fromNumber(100, "BRL"), rate, "BR");
    expect(worsens.buy(buy(5.9), buy(5.87))).toBe(true);
    expect(worsens.buy(buy(5.8), buy(5.87))).toBe(false);
  });
});

describe("repriceSell", () => {
  it("changes only the rate and what is received", () => {
    const quote = buildQuote(fromNumber(200, "USD"), 5.4, "BRL");
    expect(repriceSell(quote, 5)).toEqual({ ...quote, rate: 5, receive: fromNumber(1000, "BRL") });
  });
});

describe("isPriceRejection", () => {
  it("finds p2p.me's slippage error anywhere in the cause chain", () => {
    expect(isPriceRejection(new Error("failed", { cause: new Error("execution reverted: 0x71c4efed") }))).toBe(true);
    expect(isPriceRejection(new Error("failed", { cause: Object.assign(new Error("x"), { code: "SLIPPAGE_EXCEEDED" }) }))).toBe(true);
    expect(isPriceRejection(new Error("User rejected"))).toBe(false);
  });
});

describe("settledOr", () => {
  const quoted = fromNumber(50, "BRL");
  it("is what p2p.me settled, to the nearest cent", () => {
    expect(settledOr(49_999_997n, fromNumber(49, "BRL"))).toEqual(fromMinor(5000n, "BRL"));
  });
  it("is the quote until the order reports an amount", () => {
    expect(settledOr(undefined, quoted)).toBe(quoted);
    expect(settledOr(0n, quoted)).toBe(quoted);
  });
});
