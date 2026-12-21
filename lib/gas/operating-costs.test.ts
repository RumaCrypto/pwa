import { describe, expect, it } from "vitest";
import { fromNumber } from "@/lib/money/money";
import {
  chargeInUsdcUnits,
  mergeNetworkCost,
  mergeNetworkCostField,
  networkCostField,
  networkCostFrom,
  networkCostMoney,
  operatingCostsSummary,
  parseNetworkCost,
  serializeNetworkCost,
} from "./operating-costs";

const COP = { kind: "local" as const, currency: "COP" as const, rate: 4000 };
const USDC = { kind: "usdc" as const };

describe("chargeInUsdcUnits", () => {
  it("turns an 18-decimal charge into 6 decimals, rounded up", () => {
    expect(chargeInUsdcUnits({ kind: "paid", usdc: 12_000_000_000_000_000n }, 18)).toEqual({ kind: "paid", usdc: 12_000n });
    expect(chargeInUsdcUnits({ kind: "paid", usdc: 1n }, 18)).toEqual({ kind: "paid", usdc: 1n });
  });

  it("leaves a 6-decimal charge and a free one alone", () => {
    expect(chargeInUsdcUnits({ kind: "paid", usdc: 12_000n }, 6)).toEqual({ kind: "paid", usdc: 12_000n });
    expect(chargeInUsdcUnits({ kind: "free" }, 18)).toEqual({ kind: "free" });
  });
});

describe("networkCostFrom", () => {
  it("is included when the order triggered no gas charge", () => {
    expect(networkCostFrom([])).toEqual({ kind: "included" });
  });

  it("is free when the order used the free top-up", () => {
    expect(networkCostFrom([{ kind: "free" }])).toEqual({ kind: "free" });
  });

  it("is what was paid, summed, when the order paid for any top-up", () => {
    expect(networkCostFrom([{ kind: "free" }, { kind: "paid", usdc: 100000n }])).toEqual({ kind: "paid", usdc: 100000n });
    expect(networkCostFrom([{ kind: "paid", usdc: 100000n }, { kind: "paid", usdc: 100000n }])).toEqual({ kind: "paid", usdc: 200000n });
  });
});

describe("mergeNetworkCost", () => {
  it("treats a missing cost as included", () => {
    expect(mergeNetworkCost(undefined, undefined)).toEqual({ kind: "included" });
  });

  it("keeps a payment over a free top-up, and adds payments", () => {
    expect(mergeNetworkCost({ kind: "paid", usdc: 1n }, { kind: "free" })).toEqual({ kind: "paid", usdc: 1n });
    expect(mergeNetworkCost({ kind: "paid", usdc: 1n }, { kind: "paid", usdc: 2n })).toEqual({ kind: "paid", usdc: 3n });
    expect(mergeNetworkCost({ kind: "included" }, { kind: "free" })).toEqual({ kind: "free" });
  });
});

describe("serializeNetworkCost / parseNetworkCost", () => {
  it("round-trips every kind", () => {
    for (const cost of [{ kind: "paid", usdc: 100000n }, { kind: "free" }, { kind: "included" }] as const) {
      expect(parseNetworkCost(serializeNetworkCost(cost))).toEqual(cost);
    }
  });

  it("reads old orders without the field, or garbage, as included", () => {
    expect(parseNetworkCost(undefined)).toEqual({ kind: "included" });
    expect(parseNetworkCost("x")).toEqual({ kind: "included" });
    expect(parseNetworkCost("paid:abc")).toEqual({ kind: "included" });
  });
});

describe("networkCostMoney", () => {
  it("converts a paid top-up to the local currency at the order's rate", () => {
    expect(networkCostMoney({ kind: "paid", usdc: 100000n }, COP)).toEqual(fromNumber(400, "COP"));
  });

  it("shows a paid top-up in USDC on the advanced flows", () => {
    expect(networkCostMoney({ kind: "paid", usdc: 100000n }, USDC)).toEqual(fromNumber(0.1, "USD"));
  });

  it("has no amount when free or included", () => {
    expect(networkCostMoney({ kind: "free" }, COP)).toBeNull();
    expect(networkCostMoney({ kind: "included" }, USDC)).toBeNull();
  });

  it("converts before rounding, so a fraction of a cent of USDC still shows in pesos", () => {
    // 0.002542 USDC (a real USDC-paid gas charge) at 4000 COP = 10.168 COP.
    expect(networkCostMoney({ kind: "paid", usdc: 2542n }, COP)).toEqual(fromNumber(10.17, "COP"));
  });
});

describe("operatingCostsSummary", () => {
  it("adds the service fee and the network cost in the display currency", () => {
    const summary = operatingCostsSummary(fromNumber(0.2, "USD"), { kind: "paid", usdc: 100000n }, COP);
    expect(summary).toEqual({
      fee: fromNumber(800, "COP"),
      network: fromNumber(400, "COP"),
      networkBelowMinimum: false,
      total: fromNumber(1200, "COP"),
      totalBelowMinimum: false,
    });
  });

  it("keeps a fee already in the local currency as it is", () => {
    expect(operatingCostsSummary(fromNumber(800, "COP"), { kind: "free" }, COP)).toEqual({
      fee: fromNumber(800, "COP"),
      network: null,
      networkBelowMinimum: false,
      total: fromNumber(800, "COP"),
      totalBelowMinimum: false,
    });
  });

  it("totals zero with no fee and nothing paid", () => {
    expect(operatingCostsSummary(null, { kind: "included" }, USDC)).toEqual({
      fee: null,
      network: null,
      networkBelowMinimum: false,
      total: fromNumber(0, "USD"),
      totalBelowMinimum: false,
    });
  });

  it("marks a paid cost below one cent instead of showing 0.00", () => {
    const summary = operatingCostsSummary(null, { kind: "paid", usdc: 2542n }, USDC);
    expect(summary).toMatchObject({ network: fromNumber(0.01, "USD"), networkBelowMinimum: true, total: fromNumber(0.01, "USD"), totalBelowMinimum: true });
  });

  it("does not inflate a total that has a fee: a sub-cent network cost adds nothing to it", () => {
    const summary = operatingCostsSummary(fromNumber(0.2, "USD"), { kind: "paid", usdc: 2542n }, USDC);
    expect(summary).toMatchObject({ networkBelowMinimum: true, total: fromNumber(0.2, "USD"), totalBelowMinimum: false });
  });
});

describe("networkCostField / mergeNetworkCostField", () => {
  it("stores the cost of an action's top-ups, or nothing when the caller did not track them", () => {
    expect(networkCostField(() => [{ kind: "free" }])).toBe("free");
    expect(networkCostField(undefined)).toBeUndefined();
  });

  it("adds a later action's top-ups to what the order already stored", () => {
    expect(mergeNetworkCostField("free", () => [{ kind: "paid", usdc: 100000n }])).toBe("paid:100000");
    expect(mergeNetworkCostField(undefined, () => [])).toBe("included");
    expect(mergeNetworkCostField("paid:1", undefined)).toBe("paid:1");
  });
});
