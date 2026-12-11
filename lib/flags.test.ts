import { describe, expect, it } from "vitest";
import { parseCountries, payQrAvailable } from "./flags";

describe("payQrAvailable", () => {
  it("reads the blocked countries as a comma list, any case", () => {
    expect(parseCountries(" ec, pe ,")).toEqual(["EC", "PE"]);
    expect(parseCountries(undefined)).toEqual([]);
  });

  it("hides QR pay for a blocked residency only", () => {
    expect(payQrAvailable("EC", ["EC"])).toBe(false);
    expect(payQrAvailable("ec", ["EC"])).toBe(false);
    expect(payQrAvailable("PE", ["EC"])).toBe(true);
    expect(payQrAvailable("EC", [])).toBe(true);
  });
});
