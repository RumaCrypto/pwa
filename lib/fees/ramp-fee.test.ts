import { describe, expect, it, vi } from "vitest";
import { fromMinor } from "@/lib/money/money";
import { feeCharge, payoutFee, rampFeeOn, rateOnlyFrom, readRampFee, toUsdcUnits, waivesMinimum } from "./ramp-fee";

const T = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const usd = (cents: bigint) => fromMinor(cents, "USD");
const on = readRampFee({ enabled: "true", treasury: T, pimlico: true });

describe("readRampFee", () => {
  it("defaults to 0.25% with a $0.10 minimum once enabled", () => {
    expect(on).toEqual({ enabled: true, bps: 25, minCents: 10n, treasury: T });
  });

  it("reads the rate and minimum", () => {
    expect(readRampFee({ enabled: "true", treasury: T, bps: "75", minUsd: "0.25", pimlico: true })).toEqual({
      enabled: true,
      bps: 75,
      minCents: 25n,
      treasury: T,
    });
  });

  it("is off unless enabled", () => {
    expect(readRampFee({}).enabled).toBe(false);
    expect(readRampFee({ enabled: "1", treasury: T, pimlico: true }).enabled).toBe(false);
  });

  it("stays off, and says so, with a bad treasury, rate or minimum, or without Pimlico", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(readRampFee({ enabled: "true", treasury: T, bps: "250", pimlico: true }).enabled).toBe(false);
    expect(readRampFee({ enabled: "true", treasury: T, bps: "0", pimlico: true }).enabled).toBe(false);
    expect(readRampFee({ enabled: "true", treasury: T, bps: "1.5", pimlico: true }).enabled).toBe(false);
    expect(readRampFee({ enabled: "true", treasury: T, minUsd: "6", pimlico: true }).enabled).toBe(false);
    expect(readRampFee({ enabled: "true", treasury: "nope", pimlico: true }).enabled).toBe(false);
    expect(readRampFee({ enabled: "true", treasury: T, pimlico: false }).enabled).toBe(false);
    expect(warn).toHaveBeenCalledTimes(6);
    warn.mockRestore();
  });
});

describe("rampFeeOn", () => {
  it("charges the rate, rounded up to the cent, never under the minimum", () => {
    expect(rampFeeOn(usd(10000n), on).amount).toBe(25n);
    expect(rampFeeOn(usd(1000n), on).amount).toBe(10n);
    expect(rampFeeOn(usd(4001n), on).amount).toBe(11n);
    expect(rampFeeOn(usd(10000n), on).currency).toBe("USD");
  });

  it("caps the minimum at 2% of the amount, rounded down but at least a cent", () => {
    expect(rampFeeOn(usd(100n), on).amount).toBe(2n);
    expect(rampFeeOn(usd(123n), on).amount).toBe(2n);
    expect(rampFeeOn(usd(499n), on).amount).toBe(9n);
    expect(rampFeeOn(usd(500n), on).amount).toBe(10n);
    expect(rampFeeOn(usd(1n), on).amount).toBe(1n);
  });

  it("never drops as the amount grows, which maxSend's search relies on", () => {
    let last = 0n;
    for (let cents = 1n; cents <= 10_000n; cents++) {
      const fee = rampFeeOn(usd(cents), on).amount;
      expect(fee >= last).toBe(true);
      last = fee;
    }
  });

  it("is zero for nothing, and when off", () => {
    expect(rampFeeOn(usd(0n), on).amount).toBe(0n);
    expect(rampFeeOn(usd(10000n), readRampFee({})).amount).toBe(0n);
  });
});

describe("rateOnlyFrom", () => {
  it("is where the rate reaches the minimum, and no smaller amount pays more than it", () => {
    expect(rateOnlyFrom(on)).toEqual(usd(4000n));
    expect(rampFeeOn(usd(3999n), on)).toEqual(usd(10n));
    expect(rampFeeOn(usd(4001n), on)).toEqual(usd(11n));
  });
});

describe("toUsdcUnits", () => {
  it("turns cents into USDC's 6-decimal units", () => {
    expect(toUsdcUnits(usd(50n))).toBe(500_000n);
  });
});

describe("feeCharge", () => {
  it("is the quoted fee in USDC units, to the treasury", () => {
    expect(feeCharge(usd(50n), on)).toEqual({ amount: 500_000n, treasury: T });
  });

  it("is null with no fee, or when off", () => {
    expect(feeCharge(usd(0n), on)).toBeNull();
    expect(feeCharge(usd(50n), readRampFee({}))).toBeNull();
  });
});

describe("payoutFee", () => {
  const on = { enabled: true, bps: 50, minCents: 10n, treasury: "0x2222222222222222222222222222222222222222" as const };

  it("charges orders quoted with the on-chain fee", () => {
    expect(payoutFee({ fee: fromMinor(25n, "USD"), feeOnChain: true }, on)).toEqual({ amount: 250_000n, treasury: on.treasury });
  });

  it("charges nothing on orders stored before the fee went on chain", () => {
    expect(payoutFee({ fee: fromMinor(60n, "USD") }, on)).toBeNull();
  });
});

describe("waivesMinimum", () => {
  // 10 USDC threshold; 0.05 fixed fee on sell and pay, none on buy.
  const fees = { smallOrderThreshold: 10_000_000n, smallOrderFixedFeeBuy: 0n, smallOrderFixedFeeSell: 50_000n, smallOrderFixedFeePay: 50_000n };

  it("is true when p2p.me bills its fixed small-order fee on the order", () => {
    expect(waivesMinimum(usd(500n), "sell", fees)).toBe(true);
    expect(waivesMinimum(usd(1000n), "pay", fees)).toBe(true);
  });

  it("is false above the threshold, with no fixed fee for the kind, or without the config", () => {
    expect(waivesMinimum(usd(1001n), "sell", fees)).toBe(false);
    expect(waivesMinimum(usd(500n), "buy", fees)).toBe(false);
    expect(waivesMinimum(usd(500n), "sell", null)).toBe(false);
  });
});

describe("rampFeeOn without the minimum", () => {
  it("charges only the rate, still at least a cent", () => {
    expect(rampFeeOn(usd(500n), on, { waiveMinimum: true })).toEqual(usd(2n));
    expect(rampFeeOn(usd(100n), on, { waiveMinimum: true })).toEqual(usd(1n));
    expect(rampFeeOn(usd(500n), on)).toEqual(usd(10n));
  });
});
