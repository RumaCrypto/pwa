import { isAddress } from "viem";
import { describe, expect, it } from "vitest";
import { OWN_WALLET_NETWORKS, OWN_WALLET_TOKENS, convertModeFrom, isOwnWalletNetwork } from "./config";

describe("convertModeFrom", () => {
  it("defaults to manual", () => {
    expect(convertModeFrom(undefined)).toBe("manual");
    expect(convertModeFrom("")).toBe("manual");
    expect(convertModeFrom("whatever")).toBe("manual");
    expect(convertModeFrom("manual")).toBe("manual");
  });

  it("accepts auto", () => {
    expect(convertModeFrom("auto")).toBe("auto");
  });
});

describe("isOwnWalletNetwork", () => {
  it("accepts Arbitrum and Optimism only", () => {
    expect(isOwnWalletNetwork("arb")).toBe(true);
    expect(isOwnWalletNetwork("op")).toBe(true);
    expect(isOwnWalletNetwork("eth")).toBe(false);
    expect(isOwnWalletNetwork("tron")).toBe(false);
  });
});

describe("OWN_WALLET_TOKENS", () => {
  it.each(OWN_WALLET_NETWORKS)("%s has valid addresses and one native ETH", (network) => {
    const tokens = OWN_WALLET_TOKENS[network];
    for (const token of tokens) {
      if (token.address) expect(isAddress(token.address, { strict: true })).toBe(true);
    }
    const natives = tokens.filter((t) => t.address === null);
    expect(natives).toHaveLength(1);
    expect(natives[0].symbol).toBe("ETH");
  });
});
