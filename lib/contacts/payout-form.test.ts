import { describe, expect, it } from "vitest";
import { PAYMENT_ID_FIELDS } from "@p2pdotme/sdk/country";
import { localPayoutFields, validateLocalPayoutFields } from "./contacts";
import { fieldInput, groupLabel, initialGroup, payoutGroups, valuesToSend } from "./payout-form";

const fields = (country: string) => localPayoutFields(country);

describe("fieldInput", () => {
  it("infers keyboards from the field key", () => {
    expect(fieldInput("VE", "phone").inputMode).toBe("tel");
    expect(fieldInput("EC", "account-number").inputMode).toBe("numeric");
    expect(fieldInput("CO", "alias")).toMatchObject({ inputMode: "text", autoCapitalize: "off", autoCorrect: "off" });
    expect(fieldInput("EC", "account-name")).toMatchObject({ autoComplete: "name", autoCapitalize: "words" });
    expect(fieldInput("XX", "something-new").inputMode).toBe("text");
  });
});

describe("payoutGroups", () => {
  it("groups Peru's two optional fields", () => {
    expect(payoutGroups(fields("PE")).map((g) => g.id)).toEqual(["phone", "cci"]);
  });

  it("groups Kenya's paybill with its account", () => {
    expect(payoutGroups(PAYMENT_ID_FIELDS.KES).map((g) => g.id)).toEqual(["phone", "till", "paybill+paybillAccount"]);
  });

  it("has no groups when any field is required", () => {
    expect(payoutGroups(fields("EC"))).toEqual([]);
    expect(payoutGroups(fields("BR"))).toEqual([]);
  });

  it("labels groups from config, else from field labels", () => {
    const [phone] = payoutGroups(fields("PE"));
    expect(groupLabel("PE", phone, fields("PE"), "es")).toBe("Yape / Plin");
    const paybill = payoutGroups(PAYMENT_ID_FIELDS.KES)[2];
    expect(groupLabel("KE", paybill, PAYMENT_ID_FIELDS.KES, "es")).toContain(" + ");
  });
});

describe("initialGroup", () => {
  it("preselects the first group with a value, else the first", () => {
    const groups = payoutGroups(fields("PE"));
    expect(initialGroup(groups, { cci: "00212345678901234567" })).toBe("cci");
    expect(initialGroup(groups, { phone: "987654321", cci: "00212345678901234567" })).toBe("phone");
    expect(initialGroup(groups, {})).toBe("phone");
    expect(initialGroup([], {})).toBeNull();
  });
});

describe("valuesToSend", () => {
  it("sends only the chosen group, trimmed", () => {
    const values = { phone: " 987654321 ", cci: "0021 2345 6789 0123 4567" };
    expect(valuesToSend("PE", fields("PE"), values, "phone")).toEqual({ phone: "987654321", cci: "" });
    expect(valuesToSend("PE", fields("PE"), values, "cci")).toEqual({ phone: "", cci: "00212345678901234567" });
  });

  it("sends what p2p.me accepts for the chosen group", () => {
    const sent = valuesToSend("PE", fields("PE"), { phone: "987654321", cci: "bad" }, "phone");
    expect(validateLocalPayoutFields("PE", sent)).toBeNull();
  });

  it("sends every field when there are no groups", () => {
    expect(valuesToSend("EC", fields("EC"), { "account-type": "Ahorros", cedula: " 1710034065 " }, null)).toMatchObject({
      "account-type": "Ahorros",
      cedula: "1710034065",
    });
  });
});
