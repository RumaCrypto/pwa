import { describe, expect, it } from "vitest";
import type { Contact } from "@/lib/contacts/contacts";
import { classifyCounterparty, isPersonWalletCode, type KnownAddresses } from "./counterparty";

const DIAMOND = "0x1111111111111111111111111111111111111111";
const TREASURY = "0x2222222222222222222222222222222222222222";
const PAYMASTER = "0x3333333333333333333333333333333333333333";
const AURORA = "0x4444444444444444444444444444444444444444";
const ROSA = "0x5555555555555555555555555555555555555555";
const STRANGER = "0x6666666666666666666666666666666666666666";

const known: KnownAddresses = {
  diamond: DIAMOND,
  treasury: TREASURY,
  paymaster: PAYMASTER,
  isOtherNetwork: (address, hash) => address === AURORA || hash === "0xbridge",
};
const rosa = { id: "c1", name: "Rosa", payout: { kind: "ruma", reference: ROSA.toUpperCase().replace("0X", "0x") } } as unknown as Contact;

describe("classifyCounterparty", () => {
  it("names Ruma's own addresses, in any case", () => {
    expect(classifyCounterparty(DIAMOND, undefined, [], known)).toEqual({ type: "service", service: "localCurrency" });
    expect(classifyCounterparty(TREASURY.toUpperCase().replace("0X", "0x"), undefined, [], known)).toEqual({ type: "service", service: "rumaFee" });
    expect(classifyCounterparty(PAYMASTER, undefined, [], known)).toEqual({ type: "service", service: "networkCost" });
  });

  it("spots transfers to or from other networks by address or hash", () => {
    expect(classifyCounterparty(AURORA, undefined, [], known)).toEqual({ type: "service", service: "otherNetwork" });
    expect(classifyCounterparty(STRANGER, "0xbridge", [], known)).toEqual({ type: "service", service: "otherNetwork" });
  });

  it("uses a saved contact's name", () => {
    expect(classifyCounterparty(ROSA, undefined, [rosa], known)).toEqual({ type: "contact", contact: rosa, address: ROSA });
  });

  it("leaves anyone else as an address", () => {
    expect(classifyCounterparty(STRANGER, undefined, [rosa], known)).toEqual({ type: "address", address: STRANGER });
  });

  it("passes plain names through", () => {
    expect(classifyCounterparty("Tienda Don Beto", undefined, [], known)).toEqual({ type: "name", name: "Tienda Don Beto" });
  });
});

describe("isPersonWalletCode", () => {
  it("accepts wallets with no code or a 7702 delegation", () => {
    expect(isPersonWalletCode(undefined)).toBe(true);
    expect(isPersonWalletCode("0x")).toBe(true);
    expect(isPersonWalletCode("0xef0100e6cae83bde06e4c305530e199d7217f42808555b")).toBe(true);
  });

  it("rejects contracts", () => {
    expect(isPersonWalletCode("0x6080604052")).toBe(false);
  });
});
