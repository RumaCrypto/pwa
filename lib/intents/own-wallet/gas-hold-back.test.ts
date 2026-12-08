import { describe, expect, it } from "vitest";
import { NotEnoughUsdcForGas } from "@/lib/gas/pimlico/sender";
import { OWN_WALLET_TOKENS } from "./config";
import { gasShortfall, gasWithMargin, holdBackGas, paysOwnGas, receiveLabelKey } from "./gas-hold-back";

const token = (network: "arb" | "op", symbol: string) => OWN_WALLET_TOKENS[network].find((t) => t.symbol === symbol)!;

describe("gas hold-back", () => {
  it("finds the shortfall anywhere in the cause chain", () => {
    expect(gasShortfall(new Error("a", { cause: new Error("b", { cause: new NotEnoughUsdcForGas(5n) }) }))).toBe(5n);
    expect(gasShortfall(new Error("other"))).toBeNull();
  });

  it("holds back the gas plus a 10% margin, rounded up", () => {
    expect(gasWithMargin(100_000n)).toBe(110_000n);
    // The 653 units Optimism asked for, then 655 a few seconds later: the margin covers that.
    expect(gasWithMargin(653n)).toBe(719n);
    // After a shortfall: exactly what was asked, then 20% more.
    expect(holdBackGas(1_000_000n, 100_000n)).toBe(900_000n);
    expect(holdBackGas(1_000_000n, 100_000n, 1)).toBe(880_000n);
  });

  it("only gas-paying ERC-20s, with Pimlico on, pay their own gas", () => {
    expect(paysOwnGas(token("op", "USDT"), true)).toBe(true);
    expect(paysOwnGas(token("op", "USDT0"), true)).toBe(false);
    expect(paysOwnGas(token("arb", "ETH"), true)).toBe(false);
    expect(paysOwnGas(token("op", "USDT"), false)).toBe(false);
  });

  it("labels the estimate an upper bound when the token pays its own gas", () => {
    // The estimate quotes the whole balance; the hold-back sends less, and the signature-free screen can't size it.
    expect(receiveLabelKey(token("arb", "USDC"), true)).toBe("intents.own.convert.receiveUpTo");
    expect(receiveLabelKey(token("op", "USDT0"), true)).toBe("intents.own.convert.receive");
    expect(receiveLabelKey(token("arb", "ETH"), true)).toBe("intents.own.convert.receive");
  });
});
