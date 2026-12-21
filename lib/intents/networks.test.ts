import { describe, expect, it } from "vitest";
import { depositNetworks, quoteNetworks, NETWORKS, acceptsDeposits, assetsForNetwork, isOpenDepositAsset, findNetwork, isNetworkId, withdrawAssetsForNetwork, allWithdrawAssets, tokenList, type IntentsToken } from "./networks";

const token = (blockchain: string, symbol: string, assetId: string, decimals = 6): IntentsToken => ({
  assetId,
  blockchain,
  symbol,
  decimals,
  price: 1,
  contractAddress: null,
});

const TOKENS: IntentsToken[] = [
  token("eth", "ETH", "nep141:eth.omft.near", 18),
  token("eth", "USDT", "nep141:eth-0xdac17f958d2ee523a2206206994597c13d831ec7.omft.near"),
  token("eth", "USDC", "nep141:eth-0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48.omft.near"),
  token("eth", "PEPE", "nep141:eth-0x6982508145454ce325ddbe47a25d4ec3d2311933.omft.near", 18),
  token("arb", "USDC", "nep141:arb-0xaf88d065e77c8cc2239327c5edb3a432268e5831.omft.near"),
  // Aurora still lists the old bridge's tokens first, under a "(DEPRECATED)" symbol.
  token("bsc", "USDT(DEPRECATED)", "nep245:v2_1.omni.hot.tg:56_2CMMyVTGZkeyNZTSvS5sarzfir6g", 18),
  token("bsc", "USDT", "nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near", 18),
  token("bsc", "USDC(DEPRECATED)", "nep245:v2_1.omni.hot.tg:56_2w93GqMcEmQFDru84j3HZZWt557r", 18),
  token("bsc", "USDC", "nep141:bnb-0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d.omdep.near", 18),
  token("bsc", "BNB", "nep141:bnb.omdep.near", 18),
  token("tron", "USDT", "nep141:tron-d28a265909efecdcee7c5028585214ea0b96f015.omft.near"),
  token("tron", "USDC", "nep141:tron-usdc.omft.near"),
  token("tron", "TRX", "nep141:tron.omft.near"),
  token("near", "wNEAR", "nep141:wrap.near", 24),
  token("near", "USDC", "nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1"),
  token("near", "BTC", "nep141:nbtc.bridge.near", 8),
  token("btc", "BTC", "nep141:btc.omft.near", 8),
];

describe("network catalogue", () => {
  it("offers the networks from the spec, without Base, which has its own option", () => {
    expect(NETWORKS.map((n) => n.id)).toEqual(["eth", "arb", "op", "bsc", "tron", "btc", "near"]);
  });

  it("recognises only catalogued network ids", () => {
    expect(isNetworkId("tron")).toBe(true);
    expect(isNetworkId("base")).toBe(false);
    expect(isNetworkId("../etc")).toBe(false);
  });

  it("finds a network by id", () => {
    expect(findNetwork("btc").name).toBe("Bitcoin");
  });
});

describe("paused deposit networks", () => {
  it("takes deposits only on Ethereum, Tron and NEAR", () => {
    expect(depositNetworks(false).map((n) => n.id)).toEqual(["eth", "tron", "near"]);
    expect(acceptsDeposits("op", false)).toBe(false);
    expect(acceptsDeposits("arb", false)).toBe(false);
    expect(acceptsDeposits("btc", false)).toBe(false);
  });

  it("also lists Arbitrum, Optimism and BNB Smart Chain for own-wallet deposits", () => {
    expect(depositNetworks(true).map((n) => n.id)).toEqual(["eth", "arb", "op", "bsc", "tron", "near"]);
    expect(acceptsDeposits("arb", true)).toBe(true);
    expect(acceptsDeposits("op", true)).toBe(true);
    expect(acceptsDeposits("btc", true)).toBe(false);
  });

  it("moves Ethereum from quotes to the own wallet with the flag, and keeps it quoting without", () => {
    expect(acceptsDeposits("eth", true)).toBe(true);
    expect(quoteNetworks(true).map((n) => n.id)).toEqual(["tron", "near"]);
    expect(quoteNetworks(false).map((n) => n.id)).toEqual(["eth", "tron", "near"]);
    const ethUsdt = "nep141:eth-0xdac17f958d2ee523a2206206994597c13d831ec7.omft.near";
    expect(isOpenDepositAsset(TOKENS, ethUsdt, true)).toBe(false);
    expect(isOpenDepositAsset(TOKENS, ethUsdt, false)).toBe(true);
  });

  it("keeps refusing quotes from Arbitrum even with the own-wallet flag", () => {
    expect(isOpenDepositAsset(TOKENS, "nep141:arb-0xaf88d065e77c8cc2239327c5edb3a432268e5831.omft.near")).toBe(false);
  });

  it("accepts an offered asset of an open network", () => {
    expect(isOpenDepositAsset(TOKENS, "nep141:eth-0xdac17f958d2ee523a2206206994597c13d831ec7.omft.near", false)).toBe(true);
    expect(isOpenDepositAsset(TOKENS, "nep141:tron.omft.near")).toBe(true);
  });

  it("refuses assets of paused networks, unoffered assets and unknown ids", () => {
    expect(isOpenDepositAsset(TOKENS, "nep141:arb-0xaf88d065e77c8cc2239327c5edb3a432268e5831.omft.near")).toBe(false);
    expect(isOpenDepositAsset(TOKENS, "nep141:btc.omft.near")).toBe(false);
    expect(isOpenDepositAsset(TOKENS, "nep141:eth-0x6982508145454ce325ddbe47a25d4ec3d2311933.omft.near")).toBe(false);
    expect(isOpenDepositAsset(TOKENS, "nep141:nbtc.bridge.near")).toBe(false);
    expect(isOpenDepositAsset(TOKENS, "nep245:v2_1.omni.hot.tg:10_2R1RXDBxCyJTeMEsdXydh7xsHmz")).toBe(false);
  });

  it("still lets every network be withdrawn to", () => {
    expect(new Set(allWithdrawAssets(TOKENS).map((a) => a.network))).toEqual(new Set(["eth", "arb", "bsc", "tron", "btc", "near"]));
  });
});

describe("BNB Smart Chain", () => {
  const USDC = "nep141:bnb-0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d.omdep.near";
  const USDT = "nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near";

  it("takes deposits to the own wallet only, never to a one-time address", () => {
    expect(acceptsDeposits("bsc", true)).toBe(true);
    expect(acceptsDeposits("bsc", false)).toBe(false);
    for (const ownWallet of [true, false]) {
      for (const id of [USDC, USDT, "nep141:bnb.omdep.near"]) expect(isOpenDepositAsset(TOKENS, id, ownWallet)).toBe(false);
    }
  });

  it("withdraws to USDC and USDT only, never the deprecated listings", () => {
    expect(withdrawAssetsForNetwork(TOKENS, "bsc").map((a) => [a.assetId, a.decimals])).toEqual([
      [USDC, 18],
      [USDT, 18],
    ]);
  });
});

describe("assetsForNetwork", () => {
  it("keeps only the allowed assets of that network, stablecoins first", () => {
    expect(assetsForNetwork(TOKENS, "eth").map((a) => a.symbol)).toEqual(["USDC", "USDT", "ETH"]);
  });

  it("drops tokens from other chains", () => {
    expect(assetsForNetwork(TOKENS, "tron").map((a) => a.symbol)).toEqual(["USDT", "TRX"]);
  });

  it("shows wrapped NEAR as NEAR and ignores bridged BTC on NEAR", () => {
    expect(assetsForNetwork(TOKENS, "near")).toEqual([
      { assetId: "nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1", symbol: "USDC", decimals: 6, priceUsd: 1 },
      { assetId: "nep141:wrap.near", symbol: "NEAR", decimals: 24, priceUsd: 1 },
    ]);
  });

  it("returns nothing when the API lists no asset for the network", () => {
    expect(assetsForNetwork(TOKENS, "op")).toEqual([]);
  });
});

describe("withdrawAssetsForNetwork", () => {
  it("offers only stablecoins on EVM chains, in USDC, USDT order, tagged with the network", () => {
    expect(withdrawAssetsForNetwork(TOKENS, "eth").map((a) => [a.symbol, a.network])).toEqual([
      ["USDC", "eth"],
      ["USDT", "eth"],
    ]);
  });

  it("offers only USDT on Tron and only BTC on Bitcoin", () => {
    expect(withdrawAssetsForNetwork(TOKENS, "tron").map((a) => a.symbol)).toEqual(["USDT"]);
    expect(withdrawAssetsForNetwork(TOKENS, "btc").map((a) => a.symbol)).toEqual(["BTC"]);
  });

  it("skips what Aurora does not list and never offers native coins", () => {
    expect(withdrawAssetsForNetwork(TOKENS, "near").map((a) => a.symbol)).toEqual(["USDC"]);
    expect(withdrawAssetsForNetwork(TOKENS, "arb").map((a) => a.symbol)).toEqual(["USDC"]);
  });
});

describe("allWithdrawAssets", () => {
  it("lists every network's withdrawal assets once", () => {
    const ids = allWithdrawAssets(TOKENS).map((a) => a.assetId);
    expect(ids).toContain("nep141:btc.omft.near");
    expect(ids).not.toContain("nep141:eth.omft.near");
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("tokenList", () => {
  const TOKEN = { assetId: "a" };

  it("accepts Aurora's envelope and a bare array", () => {
    expect(tokenList({ asset_stats: [], tokens: [TOKEN] })).toEqual([TOKEN]);
    expect(tokenList([TOKEN])).toEqual([TOKEN]);
  });

  it("returns null when there is no list", () => {
    expect(tokenList({ asset_stats: [] })).toBeNull();
    expect(tokenList(null)).toBeNull();
    expect(tokenList("x")).toBeNull();
  });
});
