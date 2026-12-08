import { describe, expect, it, vi } from "vitest";
import { convertButtonKey, sentOnce } from "./convert-progress";
import type { OwnWalletConversion } from "./conversions";

describe("convertButtonKey", () => {
  it("names the step under way", () => {
    expect(convertButtonKey(null)).toBe("intents.own.convert.converting");
    expect(convertButtonKey("quoting")).toBe("intents.own.convert.quoting");
    expect(convertButtonKey("pricing")).toBe("intents.own.convert.pricing");
    expect(convertButtonKey("sending")).toBe("intents.own.convert.sending");
    expect(convertButtonKey("sent")).toBe("intents.own.convert.sending");
  });
});

describe("sentOnce", () => {
  it("hands over the sent conversion once and ignores the other steps", () => {
    const onSent = vi.fn();
    const report = sentOnce(onSent);
    const conversion = { depositAddress: "0xaaa" } as OwnWalletConversion;
    report({ step: "quoting" });
    report({ step: "sent", conversion });
    report({ step: "sent", conversion });
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(onSent).toHaveBeenCalledWith(conversion);
  });
});
