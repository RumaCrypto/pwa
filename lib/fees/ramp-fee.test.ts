import { describe, expect, it, vi } from "vitest";
import { fromMinor } from "@/lib/money/money";
import { feeCharge, payoutFee, rampFeeOn, readRampFee, toUsdcUnits } from "./ramp-fee";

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

  it("is zero for nothing, and when off", () => {
    expect(rampFeeOn(usd(0n), on).amount).toBe(0n);
    expect(rampFeeOn(usd(10000n), readRampFee({})).amount).toBe(0n);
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
