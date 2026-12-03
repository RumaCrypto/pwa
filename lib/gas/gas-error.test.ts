import { describe, expect, it } from "vitest";
import { toNumber, type Money } from "@/lib/money/money";
import { gasErrorMessage } from "./gas-error";
import { NotEnoughUsdcForGas, SponsorshipRefused } from "./pimlico/sender";

const t = (key: string, values?: Record<string, string | number>) => `${key}|${JSON.stringify(values ?? {})}`;
const format = (m: Money) => `${toNumber(m)} ${m.currency}`;

describe("gasErrorMessage", () => {
  it("finds NotEnoughUsdcForGas two levels deep and shows it in local currency at the rate", () => {
    const err = new Error("outer", { cause: new Error("middle", { cause: new NotEnoughUsdcForGas(500_000n) }) });
    const display = { kind: "local", currency: "ARS", rate: 1000 } as const;
    expect(gasErrorMessage(err, t as never, format, display)).toBe('gas.notEnoughUsdc|{"amount":"500 ARS"}');
  });

  it("shows the amount in USDC for the usdc display", () => {
    const err = new Error("outer", { cause: new NotEnoughUsdcForGas(500_000n) });
    expect(gasErrorMessage(err, t as never, format, { kind: "usdc" })).toBe('gas.notEnoughUsdc|{"amount":"0.5 USD"}');
  });

  it("maps a SponsorshipRefused cause to gas.notCovered", () => {
    const err = new Error("The network cost could not be covered", { cause: new SponsorshipRefused("no") });
    expect(gasErrorMessage(err, t as never, format, { kind: "usdc" })).toBe("gas.notCovered|{}");
  });

  it("returns null for a plain Error and non-errors", () => {
    expect(gasErrorMessage(new Error("boom"), t as never, format, { kind: "usdc" })).toBeNull();
    expect(gasErrorMessage("boom", t as never, format, { kind: "usdc" })).toBeNull();
  });

  it("survives a cause cycle", () => {
    const a = new Error("a");
    const b = new Error("b", { cause: a });
    (a as { cause?: unknown }).cause = b;
    expect(gasErrorMessage(a, t as never, format, { kind: "usdc" })).toBeNull();
  });
});
