import { isAddress } from "viem";
import { describe, expect, it } from "vitest";
import { OWN_WALLET_NETWORKS, OWN_WALLET_TOKENS, convertModeFrom, isOwnWalletNetwork, ownWalletToken } from "./config";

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
  it("accepts Ethereum, Arbitrum and Optimism only", () => {
    expect(isOwnWalletNetwork("arb")).toBe(true);
    expect(isOwnWalletNetwork("op")).toBe(true);
    expect(isOwnWalletNetwork("eth")).toBe(true);
    expect(isOwnWalletNetwork("base")).toBe(false);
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

describe("ownWalletToken", () => {
  it("finds a watched token by route segments, and nothing else", () => {
    expect(ownWalletToken("op", "USDT0")).toMatchObject({ network: "op", token: { symbol: "USDT0" } });
    expect(ownWalletToken("arb", "USDT")).toBeNull();
    expect(ownWalletToken("eth", "USDT")).toMatchObject({ network: "eth", token: { symbol: "USDT", gasToken: true } });
    expect(ownWalletToken("eth", "USDT0")).toBeNull();
    expect(ownWalletToken("base", "USDC")).toBeNull();
    expect(ownWalletToken("op", "usdc")).toBeNull();
  });
});
