import { describe, expect, it } from "vitest";
import {
  ADD_METHODS,
  OUT_METHODS,
  enabledMethods,
  isAdvanced,
  isAvailable,
} from "./methods";
import type { Flags } from "@/lib/flags";

describe("method catalogues", () => {
  it("offers the three ways in the order the designs show them", () => {
    expect(ADD_METHODS).toEqual(["bank", "cash", "wallet"]);
    expect(OUT_METHODS).toEqual(["bank", "cash", "wallet"]);
  });

  it("marks only the wallet route as advanced", () => {
    expect(ADD_METHODS.filter(isAdvanced)).toEqual(["wallet"]);
  });
});

// Typed so a new flag has to be accounted for here rather than defaulting
// silently; these suites only vary cashPoints.
const on: Flags = { cashPoints: true, card: false, multichainDeposits: false, gasPimlico: false, ownWalletDeposits: false, requestLinks: false, payQrBlockedCountries: [] };
const off: Flags = { cashPoints: false, card: false, multichainDeposits: false, gasPimlico: false, ownWalletDeposits: false, requestLinks: false, payQrBlockedCountries: [] };

describe("enabledMethods", () => {
  it("hides cash while no Ruma points exist", () => {
    expect(enabledMethods(ADD_METHODS, off)).toEqual(["bank", "wallet"]);
    expect(enabledMethods(OUT_METHODS, off)).toEqual(["bank", "wallet"]);
  });

  it("shows cash once the flag is on", () => {
    expect(enabledMethods(ADD_METHODS, on)).toEqual(["bank", "cash", "wallet"]);
  });

  it("leaves the catalogue itself untouched", () => {
    enabledMethods(ADD_METHODS, off);
    expect(ADD_METHODS).toEqual(["bank", "cash", "wallet"]);
  });
});

describe("isAvailable", () => {
  it("bank and wallet work; cash still needs a Ruma point", () => {
    expect(isAvailable("wallet")).toBe(true);
    expect(isAvailable("bank")).toBe(true);
    expect(isAvailable("cash")).toBe(false);
  });
});
