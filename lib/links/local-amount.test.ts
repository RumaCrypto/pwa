import { describe, expect, it } from "vitest";
import { approxLocal } from "./local-amount";

describe("approxLocal", () => {
  it("names the currency by its code", () => {
    expect(approxLocal(20_000_000n, 3_950, "COP", "es")).toBe("≈ 79.000 COP");
    expect(approxLocal(1_000_000n, 17.256, "MXN", "es")).toBe("≈ 17,26 MXN");
    expect(approxLocal(20_000_000n, 5.4, "BRL", "en")).toBe("≈ 108 BRL");
  });

  it("says nothing in dollars, without a rate or without an amount", () => {
    expect(approxLocal(20_000_000n, 1, "USD", "es")).toBeNull();
    expect(approxLocal(20_000_000n, null, "COP", "es")).toBeNull();
    expect(approxLocal(0n, 3_950, "COP", "es")).toBeNull();
  });
});
