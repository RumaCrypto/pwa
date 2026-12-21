import { describe, expect, it, vi } from "vitest";
import { OWN_WALLET_TOKENS } from "./config";
import { findConvertMinimum, formatMinimum, minimumToSend } from "./convert-minimum";

const from = (usd: number) => vi.fn(async (tried: number) => tried >= usd);
const token = (symbol: string) => OWN_WALLET_TOKENS.bsc.find((t) => t.symbol === symbol)!;

describe("findConvertMinimum", () => {
  it("asks once when the gas minimum already converts", async () => {
    const converts = from(0.1);
    expect(await findConvertMinimum(0.12, converts)).toBe(0.12);
    expect(converts).toHaveBeenCalledTimes(1);
  });

  it.each([[0.5, 1], [4.7, 5], [5.3, 6], [90, 100]])("finds the first step over a limit of USD %d in a few quotes", async (limit, step) => {
    const converts = from(limit);
    expect(await findConvertMinimum(0.11, converts)).toBe(step);
    expect(converts.mock.calls.length).toBeLessThanOrEqual(5);
  });

  it("never goes under the gas minimum", async () => {
    expect(await findConvertMinimum(18, from(19))).toBe(20);
  });

  it("is null when nothing converts or the gas cost is unknown", async () => {
    expect(await findConvertMinimum(0.11, from(1_000))).toBeNull();
    const converts = from(1);
    expect(await findConvertMinimum(Infinity, converts)).toBeNull();
    expect(converts).not.toHaveBeenCalled();
  });

  it("lets a failed quote through, instead of taking it for a refusal", async () => {
    await expect(findConvertMinimum(1, async () => Promise.reject(new Error("offline")))).rejects.toThrow("offline");
  });
});

describe("minimumToSend", () => {
  it("rounds up, and adds the gas reserve to the native coin", () => {
    // 6 / 445 + 0.0002 = 0.01368
    expect(minimumToSend(6, 445, "bsc", token("BNB"))).toBe(0.014);
    expect(minimumToSend(0.112, 1, "bsc", token("USDT"))).toBe(0.12);
    expect(minimumToSend(20, 1, "bsc", token("USDT"))).toBe(20);
  });

  it("is written in the user's locale", () => {
    expect(formatMinimum(0.014, "BNB", "en")).toBe("0.014 BNB");
    expect(formatMinimum(0.014, "BNB", "pt")).toBe("0,014 BNB");
  });
});
