import { describe, expect, it } from "vitest";
import { toNumber, type Money } from "@/lib/money/money";
import { describeCauses, gasErrorMessage, isUncoveredGas } from "./gas-error";
import { NotEnoughUsdcForFee } from "@/lib/send/order-execution";
import { NotEnoughUsdcForGas, SponsorshipRefused } from "./pimlico/sender";
import { InsufficientFundsForGas } from "./pimlico/transport";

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

  it("says how much USDC the order and Ruma's fee need", () => {
    const err = new Error("outer", { cause: new NotEnoughUsdcForFee(10_100_000n) });
    expect(gasErrorMessage(err, t as never, format, { kind: "usdc" })).toBe('gas.notEnoughForFee|{"amount":"10.1 USD"}');
  });

  it("maps a SponsorshipRefused cause to gas.notCovered", () => {
    const err = new Error("The network cost could not be covered", { cause: new SponsorshipRefused("no") });
    expect(gasErrorMessage(err, t as never, format, { kind: "usdc" })).toBe("gas.notCovered|{}");
  });

  it("maps InsufficientFundsForGas to gas.insufficientFunds, under the SDK's wrapper", () => {
    const insufficient = new InsufficientFundsForGas({ cause: new SponsorshipRefused("no") });
    const err = new Error("walletClient.sendTransaction rejected", { cause: insufficient });
    expect(gasErrorMessage(err, t as never, format, { kind: "usdc" })).toBe("gas.insufficientFunds|{}");
    expect(isUncoveredGas(err)).toBe(true);
  });

  it("still names the USDC to keep when that is why Pimlico could not pay", () => {
    const err = new Error("outer", { cause: new InsufficientFundsForGas({ cause: new NotEnoughUsdcForGas(500_000n) }) });
    expect(gasErrorMessage(err, t as never, format, { kind: "usdc" })).toBe('gas.notEnoughUsdc|{"amount":"0.5 USD"}');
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

describe("describeCauses", () => {
  it("lists every error in the chain down to the innermost reason, one line each", () => {
    // The arb failure: viem's wrappers over the transport's wrapper over Pimlico's refusal.
    const pimlico = Object.assign(new Error("maxPriorityFeePerGas must be at least 132000 (current maxPriorityFeePerGas: 0)"), { code: -32602 });
    const refused = new SponsorshipRefused("maxPriorityFeePerGas must be at least 132000 (current maxPriorityFeePerGas: 0)", { cause: pimlico });
    const wrapped = new Error("The network cost could not be covered", { cause: refused });
    const viem = Object.assign(new Error("An unknown RPC error occurred.\n\nDetails: The network cost could not be covered\nVersion: viem@2"), {
      name: "ContractFunctionExecutionError",
      shortMessage: "An unknown RPC error occurred.",
      cause: wrapped,
    });
    expect(describeCauses(viem)).toBe(
      [
        "ContractFunctionExecutionError: An unknown RPC error occurred.",
        "← Error: The network cost could not be covered",
        "← SponsorshipRefused: maxPriorityFeePerGas must be at least 132000 (current maxPriorityFeePerGas: 0)",
        "← Error (-32602): maxPriorityFeePerGas must be at least 132000 (current maxPriorityFeePerGas: 0)",
      ].join("\n"),
    );
  });

  it("stops on a cycle and copes with non-errors", () => {
    const a = new Error("a");
    const b = new Error("b", { cause: a });
    (a as { cause?: unknown }).cause = b;
    expect(describeCauses(b)).toBe("Error: b\n← Error: a");
    expect(describeCauses("plain")).toBe("plain");
  });
});
