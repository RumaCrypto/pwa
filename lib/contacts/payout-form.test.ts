import { describe, expect, it } from "vitest";
import { PAYMENT_ID_FIELDS } from "@p2pdotme/sdk/country";
import { localPayoutFields, validateLocalPayoutFields } from "./contacts";
import type { Translate } from "@/lib/i18n/i18n-context";
import { checkAll, checkField, fieldInput, formatForDisplay, groupLabel, initialGroup, payoutGroups, stripFormat, valuesToSend } from "./payout-form";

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

describe("checkField", () => {
  const t: Translate = (key, values) => `${key}${values ? JSON.stringify(values) : ""}`;
  const pe = fields("PE");
  const ec = fields("EC");
  const f = (list: typeof pe, key: string) => list.find((field) => field.key === key)!;

  it("asks for a missing required field", () => {
    expect(checkField("EC", f(ec, "cedula"), "  ", "es", t)).toBe("payoutForm.error.required");
  });

  it("uses the country's own error when configured", () => {
    expect(checkField("EC", f(ec, "cedula"), "171003", "es", t)).toBe("La cédula tiene 10 dígitos y el RUC 13.");
  });

  it("falls back to a generic error with the placeholder as example", () => {
    expect(checkField("EC", f(ec, "account-number"), "12", "es", t)).toBe('payoutForm.error.invalid{"example":"2100123456"}');
  });

  it("never shows the SDK's placeholder constants as an example", () => {
    const field = { ...f(pe, "cci"), placeholder: "PERU_CCI_PLACEHOLDER" };
    expect(checkField("XX", field, "1", "es", t)).toBe("payoutForm.error.invalidNoExample");
  });

  it("validates a formatted value without its spaces", () => {
    expect(checkField("PE", f(pe, "cci"), "0021 2345 6789 0123 4567", "es", t)).toBeNull();
  });
});

describe("format", () => {
  it("formats and strips blocks", () => {
    expect(formatForDisplay("00212345678901234567", [4, 4, 4, 4, 4])).toBe("0021 2345 6789 0123 4567");
    expect(formatForDisplay("0021 2345 67", [4, 4, 4, 4, 4])).toBe("0021 2345 67");
    expect(formatForDisplay("juan perez")).toBe("juan perez");
    expect(stripFormat("0021 2345 6789 0123 4567", [4, 4, 4, 4, 4])).toBe("00212345678901234567");
    expect(stripFormat("juan perez")).toBe("juan perez");
  });
});

describe("checkAll", () => {
  it("marks every failing field in the chosen group only", () => {
    const pe = fields("PE");
    const ec = fields("EC");
    expect(checkAll("PE", pe, { phone: "", cci: "bad" }, "phone")).toEqual(["phone"]);
    expect(checkAll("EC", ec, {}, null)).toEqual(ec.map((field) => field.key));
  });
});

describe("checkField copy for described placeholders", () => {
  const t: Translate = (key, values) => `${key}${values ? JSON.stringify(values) : ""}`;
  const f = (country: string, key: string) => fields(country).find((field) => field.key === key)!;

  it("gives fields whose placeholder is a description their own error", () => {
    expect(checkField("PE", f("PE", "cci"), "123", "es", t)).toBe("El CCI tiene 20 dígitos.");
    expect(checkField("BO", f("BO", "account"), "12", "es", t)).toBe("El número de cuenta tiene de 8 a 20 dígitos.");
    expect(checkField("BR", f("BR", "pix"), "x", "es", t)).not.toContain("payoutForm.error.invalid");
  });
});
