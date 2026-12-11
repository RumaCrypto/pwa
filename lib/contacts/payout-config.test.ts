import { describe, expect, it } from "vitest";
import { localPayoutFieldLabel, localPayoutFieldPlaceholder, localPayoutFields } from "./contacts";
import { PAYOUT_CONFIG, fieldConfig } from "./payout-config";

describe("payout config", () => {
  it("keeps today's labels and placeholders", () => {
    const pe = localPayoutFields("PE");
    expect(localPayoutFieldLabel("PE", pe[0], "es")).toBe("Teléfono Yape / Plin");
    expect(localPayoutFieldPlaceholder("BR", localPayoutFields("BR")[0], "pt")).toBe("Chave Pix, e-mail, telefone ou código");
  });

  it("configures EC's account type as Ahorros/Corriente without Otro", () => {
    expect(fieldConfig("EC", "account-type")).toMatchObject({ options: ["Ahorros", "Corriente"], allowOther: false });
    expect(fieldConfig("EC", "account-type").optionLabels?.Ahorros.en).toBe("Savings");
  });

  it("lists banks with Otro for VE and EC", () => {
    expect(fieldConfig("VE", "bank")).toMatchObject({ allowOther: true });
    expect(fieldConfig("VE", "bank").options).toContain("Banesco");
    expect(fieldConfig("EC", "bank-name").options).toContain("Banco Pichincha");
  });

  it("names Peru's groups", () => {
    expect(PAYOUT_CONFIG.PE.groups?.phone.es).toBe("Yape / Plin");
    expect(PAYOUT_CONFIG.PE.groups?.cci.es).toBe("CCI");
  });

  it("formats Peru's CCI in blocks of four", () => {
    expect(fieldConfig("PE", "cci").format).toEqual([4, 4, 4, 4, 4]);
  });

  it("returns an empty config for unknown fields", () => {
    expect(fieldConfig("KE", "phone")).toEqual({});
  });
});
