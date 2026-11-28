import { describe, expect, it } from "vitest";
import { readDripConfig } from "./config";
import { decideTopUp, minBalanceWei, requiredBalanceWei, usdCentsToWei } from "./policy";

const config = readDripConfig({});
const fee = 7_000_000n; // 0.007 gwei
const price = 200000000000n; // US$2,000 with Chainlink's 8 decimals
const base = { balanceWei: 0n, maxFeePerGas: fee, ethUsdPrice: price, userSendsToday: 0, globalWeiToday: 0n, config };

describe("usdCentsToWei", () => {
  it("converts US$0.10 at US$2,000 to 0.00005 ETH", () => {
    expect(usdCentsToWei(10n, price)).toBe(50000000000000n);
  });

  it("converts US$10 at US$2,000 to 0.005 ETH", () => {
    expect(usdCentsToWei(1000n, price)).toBe(5000000000000000n);
  });
});

describe("minBalanceWei", () => {
  it("uses enough for the heaviest transaction twice over when gas makes that the larger amount", () => {
    expect(minBalanceWei(config, fee)).toBe(35000000000000n);
  });

  it("uses the configured floor when gas is cheap", () => {
    expect(minBalanceWei(config, 1_000_000n)).toBe(30000000000000n);
  });
});

describe("requiredBalanceWei", () => {
  it("is the estimated gas times the fee, twice over", () => {
    expect(requiredBalanceWei(1_500_000n, fee)).toBe(21000000000000n);
  });
});

describe("decideTopUp", () => {
  it("does not send when the balance already reaches the threshold", () => {
    expect(decideTopUp({ ...base, balanceWei: 35000000000000n })).toEqual({ send: false, reason: "balance_ok" });
  });

  it("sends exactly US$0.10 of ETH to an empty wallet", () => {
    expect(decideTopUp(base)).toEqual({ send: true, amountWei: 50000000000000n });
  });

  it("sends what the threshold needs when a gas spike makes it more than US$0.10", () => {
    expect(decideTopUp({ ...base, maxFeePerGas: 100_000_000n })).toEqual({ send: true, amountWei: 500000000000000n });
  });

  it("stops at the per-user daily cap", () => {
    expect(decideTopUp({ ...base, userSendsToday: 3 })).toEqual({ send: false, reason: "user_daily_cap" });
  });

  it("stops when the send would pass the global daily budget", () => {
    expect(decideTopUp({ ...base, globalWeiToday: 4960000000000000n })).toEqual({ send: false, reason: "global_daily_cap" });
  });
});
