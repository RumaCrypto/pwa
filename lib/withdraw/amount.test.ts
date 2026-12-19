import { describe, expect, it, vi } from "vitest";
import { balanceToMoney, fitsBalance, maxSend, sellReserve, sendCosts, shareOfMax, toDraft } from "./amount";
import { feeOn } from "@/lib/send/quote";
import { add, fromNumber } from "@/lib/money/money";

const usd = (n: number) => fromNumber(n, "USD");

vi.mock("@/lib/fees/ramp-fee", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/fees/ramp-fee")>()),
  RAMP_FEE: { enabled: true, bps: 50, minCents: 10n, treasury: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" },
}));

describe("balanceToMoney", () => {
  it("truncates USDC's six decimals to cents, never rounding up past what's there", () => {
    expect(balanceToMoney("9.995")).toEqual(usd(9.99));
    expect(balanceToMoney("6.4")).toEqual(usd(6.4));
    expect(balanceToMoney("0.009999")).toEqual(usd(0));
  });
});

describe("fitsBalance", () => {
  it("counts the fee: the send plus its 0.5% must fit", () => {
    expect(fitsBalance(usd(100), usd(100.5))).toBe(true);
    expect(fitsBalance(usd(100), usd(100.49))).toBe(false);
  });
});

describe("maxSend", () => {
  it("is the largest send whose total still fits the balance", () => {
    for (const balance of [usd(10), usd(6.4), usd(100.5), usd(1234.56), usd(0.11), usd(0.01)]) {
      const max = maxSend(balance);
      expect(add(max, feeOn(max)).amount <= balance.amount).toBe(true);
      const oneCentMore = { ...max, amount: max.amount + 1n };
      expect(add(oneCentMore, feeOn(oneCentMore)).amount > balance.amount).toBe(true);
    }
  });

  it("leaves room for the fee's minimum", () => {
    expect(maxSend(usd(10.1))).toEqual(usd(10));
    expect(maxSend(usd(100.5))).toEqual(usd(100));
    // Under $5 that minimum is capped at 2%: 4.00 + 0.08.
    expect(maxSend(usd(4.08))).toEqual(usd(4));
    expect(maxSend(usd(0.01))).toEqual(usd(0));
  });

  it("is zero with an empty balance", () => {
    expect(maxSend(usd(0))).toEqual(usd(0));
  });

  it("never goes past the sell limit when one is given", () => {
    expect(maxSend(usd(1005), usd(300))).toEqual(usd(300));
    // Below the limit, the balance is what binds.
    expect(maxSend(usd(100.5), usd(300))).toEqual(usd(100));
    expect(maxSend(usd(100.5), usd(0))).toEqual(usd(0));
  });
});

describe("sellReserve", () => {
  const fees = { smallOrderThreshold: 10_000_000n, smallOrderFixedFeeBuy: 0n, smallOrderFixedFeeSell: 50_000n, smallOrderFixedFeePay: 50_000n };

  it("holds back gas, plus the small-order fee at or under the threshold", () => {
    expect(sellReserve(fees)(usd(10))).toEqual(usd(0.07));
    expect(sellReserve(fees)(usd(10.01))).toEqual(usd(0.02));
    expect(sellReserve(null)(usd(5))).toEqual(usd(0.02));
  });

  it("leaves Max room for the fee, gas and small-order fee", () => {
    const max = maxSend(usd(5), null, fees);
    expect(fitsBalance(max, usd(5), fees)).toBe(true);
    // 4.90 + 0.03 fee (no minimum: p2p.me bills its own) + 0.07 = 5.00
    expect(max).toEqual(usd(4.9));
  });
});

describe("shareOfMax", () => {
  it("takes a share of the max and rounds down, so it always fits", () => {
    const balance = usd(100.5); // max is exactly 100.00
    expect(shareOfMax(balance, 25)).toEqual(usd(25));
    expect(shareOfMax(balance, 50)).toEqual(usd(50));
    expect(shareOfMax(balance, 100)).toEqual(usd(100));
    // Max is 4.07, so a quarter is 1.0175.
    expect(shareOfMax(usd(4.15), 25)).toEqual(usd(1.01));
  });

  it("takes the share of the limit when the limit is below the balance", () => {
    expect(shareOfMax(usd(1005), 25, usd(300))).toEqual(usd(75));
    expect(shareOfMax(usd(1005), 100, usd(300))).toEqual(usd(300));
  });
});

describe("toDraft", () => {
  it("writes the keypad's draft: no trailing zeros, '.' as separator", () => {
    expect(toDraft(usd(25))).toBe("25");
    expect(toDraft(usd(12.5))).toBe("12.5");
    expect(toDraft(usd(0.07))).toBe("0.07");
    expect(toDraft(usd(1234.56))).toBe("1234.56");
  });
});

describe("sendCosts", () => {
  const fees = { smallOrderThreshold: 10_000_000n, smallOrderFixedFeeBuy: 0n, smallOrderFixedFeeSell: 50_000n, smallOrderFixedFeePay: 50_000n };

  it("itemizes a send: Ruma's fee, the network ceiling, p2p.me's small-order fee, and what leaves the balance", () => {
    expect(sendCosts(usd(6), null)).toEqual({ fee: usd(0.1), atMinimum: true, network: usd(0.02), orderFee: usd(0), total: usd(6.12) });
    // Under $5 the minimum is capped at 2%.
    expect(sendCosts(usd(1.23), null)).toEqual({ fee: usd(0.02), atMinimum: true, network: usd(0.02), orderFee: usd(0), total: usd(1.27) });
    // 500 at 0.5%: 2.50, above the minimum.
    expect(sendCosts(usd(500), null)).toEqual({ fee: usd(2.5), atMinimum: false, network: usd(0.02), orderFee: usd(0), total: usd(502.52) });
  });

  it("adds p2p.me's fee and drops Ruma's minimum on a small sale", () => {
    expect(sendCosts(usd(4.9), fees)).toEqual({ fee: usd(0.03), atMinimum: false, network: usd(0.02), orderFee: usd(0.05), total: usd(5) });
  });
});

describe("pay orders", () => {
  const fees = { smallOrderThreshold: 10_000_000n, smallOrderFixedFeeBuy: 0n, smallOrderFixedFeeSell: 50_000n, smallOrderFixedFeePay: 70_000n };

  it("use p2p.me's pay fee, not the sell one", () => {
    expect(sendCosts(usd(4.9), fees, "pay")).toEqual({ fee: usd(0.03), atMinimum: false, network: usd(0.02), orderFee: usd(0.07), total: usd(5.02) });
    expect(fitsBalance(usd(4.9), usd(5), fees, "pay")).toBe(false);
    expect(maxSend(usd(5), null, fees, "pay")).toEqual(usd(4.88));
  });
});

describe("Ruma's minimum on small sales", () => {
  const fees = { smallOrderThreshold: 10_000_000n, smallOrderFixedFeeBuy: 0n, smallOrderFixedFeeSell: 50_000n, smallOrderFixedFeePay: 50_000n };

  it("is waived when p2p.me bills its small-order fee, so Max holds back only the rate", () => {
    // 4.90 + 0.03 fee (0.5%) + 0.02 gas + 0.05 p2p.me = 5.00
        expect(maxSend(usd(5), null, fees)).toEqual(usd(4.9));
  });
});
