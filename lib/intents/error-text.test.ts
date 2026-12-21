import { describe, expect, it } from "vitest";
import { IntentsApiError } from "./api";
import { intentsErrorText, isAmountRefused, isNoLiquidity } from "./error-text";

const t = (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key);
const USDC = { symbol: "USDC", decimals: 6 };
const tooLow = (amount: string) => new IntentsApiError(`Amount is too low for bridge, try at least ${amount}`, 400);

describe("intentsErrorText", () => {
  it("shows Aurora's minimum in the token sent, not in its smallest unit", () => {
    expect(intentsErrorText(tooLow("150000"), t, USDC)).toBe('intents.errors.minimum {"amount":"0.15","symbol":"USDC"}');
    expect(intentsErrorText(tooLow("150000000000000000"), t, { symbol: "ETH", decimals: 18 })).toBe('intents.errors.minimum {"amount":"0.15","symbol":"ETH"}');
  });

  it("rounds an 18-decimal minimum up to 6 decimals", () => {
    expect(intentsErrorText(tooLow("100000000000000001"), t, { symbol: "USDT", decimals: 18 })).toBe('intents.errors.minimum {"amount":"0.100001","symbol":"USDT"}');
  });

  it("gives no number when it cannot tell one", () => {
    expect(intentsErrorText(tooLow("150000"), t)).toBe("intents.errors.tooLow");
    expect(intentsErrorText(tooLow("1.5"), t, USDC)).toBe("intents.errors.tooLow");
    expect(intentsErrorText(new IntentsApiError("Amount is too low", 400), t, USDC)).toBe("intents.errors.tooLow");
  });

  it("says a token can't be converted right now, not that the details are wrong", () => {
    expect(intentsErrorText(new IntentsApiError("No liquidity available", 400), t, { symbol: "BNB", decimals: 18 })).toBe("intents.errors.noLiquidity");
  });

  it("tells no liquidity from any other failure", () => {
    expect(isNoLiquidity(new IntentsApiError("No liquidity available", 400))).toBe(true);
    expect(isNoLiquidity(new IntentsApiError("Unsupported asset", 422))).toBe(false);
    expect(isNoLiquidity(new TypeError("Failed to fetch"))).toBe(false);
  });

  it("knows a refusal a larger amount may solve", () => {
    expect(isAmountRefused(new IntentsApiError("No liquidity available", 400))).toBe(true);
    expect(isAmountRefused(tooLow("150000"))).toBe(true);
    expect(isAmountRefused(new IntentsApiError("Too many requests, try again in a minute", 429))).toBe(false);
  });

  it("never shows Aurora's English for any other refusal", () => {
    expect(intentsErrorText(new IntentsApiError("Unsupported asset", 422), t, USDC)).toBe("intents.errors.refused");
  });

  it("keeps the copy of the errors we already know", () => {
    expect(intentsErrorText(new IntentsApiError("Recipient is a token contract", 422), t, USDC)).toBe("withdrawFlow.errors.tokenContract");
    expect(intentsErrorText(new TypeError("Failed to fetch"), t, USDC)).toBe("intents.errors.generic");
  });
});
