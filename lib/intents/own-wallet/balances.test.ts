import { describe, expect, it } from "vitest";
import { parseEther } from "viem";
import type { Address } from "viem";
import type { IntentsToken } from "../networks";
import {
  ETH_CONVERSION_GAS_UNITS,
  balanceRow,
  canPayGas,
  canReturnBelowMin,
  classifyBalance,
  classifyOwnBalance,
  estimateConversionGasUsd,
  ethGasReserve,
  formatTokenAmount,
  heldBelowMin,
  isBelowMin,
  minConvertUsd,
  readOwnWalletBalances,
  shownAmount,
  spendableAmount,
  type OwnWalletBalance,
  type Sponsorship,
} from "./balances";
import { OWN_WALLET_TOKENS, type OwnWalletNetwork } from "./config";

const owner = "0x1111111111111111111111111111111111111111" as Address;
const arb = OWN_WALLET_TOKENS.arb;
const tok = (network: OwnWalletNetwork, symbol: string) => OWN_WALLET_TOKENS[network].find((t) => t.symbol === symbol)!;

describe("readOwnWalletBalances", () => {
  it("returns only balances above zero", async () => {
    const client = {
      multicall: async () => [
        { status: "success", result: 5_000_000n },
        { status: "success", result: 0n },
      ],
      getBalance: async () => 0n,
    };
    const result = await readOwnWalletBalances(client as never, "arb", owner);
    expect(result).toEqual([{ network: "arb", token: arb[0], amount: 5_000_000n }]);
  });

  it("skips a failed token without dropping the rest", async () => {
    const client = {
      multicall: async () => [
        { status: "failure", error: new Error("x") },
        { status: "success", result: 7n },
      ],
      getBalance: async () => parseEther("0.01"),
    };
    const result = await readOwnWalletBalances(client as never, "arb", owner);
    expect(result.map((b) => b.token.symbol)).toEqual(["USDT0", "ETH"]);
  });
});

const listed = (blockchain: string, symbol: string, assetId: string, contractAddress: string | null, price = 1): IntentsToken => ({
  assetId,
  blockchain,
  symbol,
  price,
  decimals: symbol === "ETH" ? 18 : 6,
  contractAddress,
});
const aurora: IntentsToken[] = [
  listed("arb", "USDT", "usdt0-arb", tok("arb", "USDT0").address!.toLowerCase()),
  listed("arb", "ETH", "eth-arb", null, 3000),
  listed("op", "USDC", "usdc-op", tok("op", "USDC").address),
];
const bal = (network: OwnWalletNetwork, symbol: string, amount: bigint): OwnWalletBalance => ({ network, token: tok(network, symbol), amount });

const NONE: Sponsorship = { eth: [], arb: [], op: [] };

describe("classifyBalance", () => {
  const reserve = parseEther("0.0005");
  const opUsdt0 = [...aurora, listed("op", "USDT0", "usdt0-op", tok("op", "USDT0").address)];
  it("is convertible for a token Pimlico can't charge in only where its transfer is sponsored", () => {
    const sponsored: Sponsorship = { eth: [], arb: [], op: [tok("op", "USDT0").address!.toLowerCase() as Address] };
    expect(classifyBalance(bal("op", "USDT0", 5_000_000n), opUsdt0, reserve, sponsored)).toEqual({ kind: "convertible", assetId: "usdt0-op", priceUsd: 1 });
    expect(classifyBalance(bal("op", "USDT0", 5_000_000n), opUsdt0, reserve, NONE)).toEqual({ kind: "review" });
  });
  it("keeps an unsponsored token's dust as dust", () => {
    expect(classifyBalance(bal("op", "USDT0", 300_000n), opUsdt0, reserve, NONE)).toMatchObject({ kind: "dust" });
  });
  it("is convertible when Aurora lists it, matched by contract", () => {
    expect(classifyBalance(bal("arb", "USDT0", 50_000_000n), aurora, reserve, NONE)).toEqual({ kind: "convertible", assetId: "usdt0-arb", priceUsd: 1 });
  });
  it("needs review when Aurora does not list it on that network", () => {
    expect(classifyBalance(bal("op", "USDT", 80_000_000n), aurora, reserve, NONE)).toEqual({ kind: "review" });
  });
  it("is dust, not review, for a tiny unlisted stablecoin balance", () => {
    expect(classifyBalance(bal("op", "USDT", 300_000n), aurora, reserve, NONE)).toMatchObject({ kind: "dust" });
  });
  it("treats unlisted ETH as dust under the reserve and review above it", () => {
    expect(classifyBalance(bal("op", "ETH", parseEther("0.0004")), aurora, reserve, NONE)).toMatchObject({ kind: "dust" });
    expect(classifyBalance(bal("op", "ETH", parseEther("0.01")), aurora, reserve, NONE)).toEqual({ kind: "review" });
  });
  it("is dust below the minimum", () => {
    expect(classifyBalance(bal("op", "USDC", 300_000n), aurora, reserve, NONE)).toMatchObject({ kind: "dust" });
  });
  it("subtracts the gas reserve from ETH before valuing", () => {
    expect(classifyBalance(bal("arb", "ETH", parseEther("0.0004")), aurora, reserve, NONE)).toMatchObject({ kind: "dust" });
    expect(classifyBalance(bal("arb", "ETH", parseEther("0.01")), aurora, reserve, NONE)).toMatchObject({ kind: "convertible", assetId: "eth-arb" });
  });
});

describe("minConvertUsd", () => {
  it("is USD 1 on Arbitrum and Optimism whatever the gas", () => {
    expect(minConvertUsd("arb", null)).toBe(1);
    expect(minConvertUsd("op", 5)).toBe(1);
  });
  it("on Ethereum is ten times the gas, never under USD 1, and unknown without an estimate", () => {
    expect(minConvertUsd("eth", 1)).toBe(10);
    expect(minConvertUsd("eth", 0.05)).toBe(1);
    expect(minConvertUsd("eth", null)).toBe(Infinity);
  });
});

describe("ethGasReserve", () => {
  it("keeps 0.002 ETH on Ethereum and 0.0002 on the L2s", () => {
    expect(ethGasReserve("eth")).toBe(parseEther("0.002"));
    expect(ethGasReserve("arb")).toBe(parseEther("0.0002"));
    expect(ethGasReserve("op")).toBe(parseEther("0.0002"));
  });
});

describe("estimateConversionGasUsd", () => {
  const tokens = [listed("eth", "ETH", "eth-eth", null, 2000)];
  it("prices the conversion gas at Aurora's ETH price", () => {
    // 4 gwei × gas units × $2000
    const expected = Number(4n * ETH_CONVERSION_GAS_UNITS) / 1e9 * 2000;
    expect(estimateConversionGasUsd("eth", { gasPrice: 4_000_000_000n, tokens })).toBeCloseTo(expected);
  });
  it("is null without a gas price or an ETH price", () => {
    expect(estimateConversionGasUsd("eth", { gasPrice: null, tokens })).toBeNull();
    expect(estimateConversionGasUsd("eth", { gasPrice: 1n, tokens: [] })).toBeNull();
  });
});

describe("classifyBalance on Ethereum", () => {
  const eth: IntentsToken[] = [
    listed("eth", "USDC", "usdc-eth", tok("eth", "USDC").address!.toLowerCase()),
    listed("eth", "ETH", "eth-eth", null, 2000),
  ];
  it("is below the minimum under ten times the gas, convertible over it, dust under USD 1", () => {
    expect(classifyBalance(bal("eth", "USDC", 15_000_000n), eth, ethGasReserve("eth"), NONE, 2)).toEqual({ kind: "below_min", minUsd: 20 });
    expect(classifyBalance(bal("eth", "USDC", 25_000_000n), eth, ethGasReserve("eth"), NONE, 2)).toEqual({ kind: "convertible", assetId: "usdc-eth", priceUsd: 1 });
    expect(classifyBalance(bal("eth", "USDC", 500_000n), eth, ethGasReserve("eth"), NONE, 2)).toMatchObject({ kind: "dust" });
  });
  it("never offers to convert without a gas estimate", () => {
    expect(classifyBalance(bal("eth", "USDC", 500_000_000n), eth, ethGasReserve("eth"), NONE, null)).toEqual({ kind: "below_min", minUsd: null });
  });
  it("values ETH after its 0.002 reserve", () => {
    // 0.0125 ETH less 0.002 = 0.0105 ETH = $21 at $2000
    expect(classifyOwnBalance(bal("eth", "ETH", parseEther("0.0125")), eth, NONE, {})).toEqual({ kind: "below_min", minUsd: null });
    expect(classifyBalance(bal("eth", "ETH", parseEther("0.0125")), eth, ethGasReserve("eth"), NONE, 2)).toMatchObject({ kind: "convertible" });
    expect(classifyBalance(bal("eth", "ETH", parseEther("0.011")), eth, ethGasReserve("eth"), NONE, 2)).toEqual({ kind: "below_min", minUsd: 20 });
    expect(classifyBalance(bal("eth", "ETH", parseEther("0.0019")), eth, ethGasReserve("eth"), NONE, 2)).toMatchObject({ kind: "dust" });
  });
  it("reads the gas price from the balances read", () => {
    // 1 gwei × 250k × $2000 = $0.50 → minimum $5
    expect(classifyOwnBalance(bal("eth", "USDC", 4_000_000n), eth, NONE, { eth: 1_000_000_000n })).toEqual({ kind: "below_min", minUsd: 5 });
    expect(classifyOwnBalance(bal("eth", "USDC", 6_000_000n), eth, NONE, { eth: 1_000_000_000n })).toMatchObject({ kind: "convertible" });
  });
});

describe("below the minimum is shown, never hidden", () => {
  const arbList: IntentsToken[] = [
    listed("arb", "USDC", "usdc-arb", tok("arb", "USDC").address!.toLowerCase()),
    listed("arb", "ETH", "eth-arb", null, 3000),
  ];
  const eth: IntentsToken[] = [listed("eth", "USDC", "usdc-eth", tok("eth", "USDC").address!.toLowerCase()), listed("eth", "ETH", "eth-eth", null, 2000)];

  it("lists 0.20 USDC on Arbitrum as below the minimum of USD 1, with its whole amount and no return", () => {
    const b = bal("arb", "USDC", 200_000n);
    const status = classifyOwnBalance(b, arbList, NONE, {});
    expect(status).toEqual({ kind: "dust", minUsd: 1 });
    expect(isBelowMin(status)).toBe(true);
    expect(balanceRow(status)).toBe("below_min");
    expect(canReturnBelowMin(status)).toBe(false);
    expect(shownAmount(b, status)).toBe(200_000n);
  });

  it("counts ETH under its gas reserve as arrived, shown in full", () => {
    const b = bal("arb", "ETH", parseEther("0.0001"));
    const status = classifyOwnBalance(b, arbList, NONE, {});
    expect(status).toEqual({ kind: "dust", minUsd: 1 });
    expect(balanceRow(status)).toBe("below_min");
    expect(shownAmount(b, status)).toBe(parseEther("0.0001"));
  });

  it("presents Ethereum's dust and below_min the same way, returning only from USD 1", () => {
    const gas = { eth: 1_000_000_000n }; // $0.50 → minimum $5
    const dust = classifyOwnBalance(bal("eth", "USDC", 500_000n), eth, NONE, gas);
    const under = classifyOwnBalance(bal("eth", "USDC", 3_000_000n), eth, NONE, gas);
    expect(dust).toEqual({ kind: "dust", minUsd: 5 });
    expect(under).toEqual({ kind: "below_min", minUsd: 5 });
    expect([balanceRow(dust), balanceRow(under)]).toEqual(["below_min", "below_min"]);
    expect([canReturnBelowMin(dust), canReturnBelowMin(under)]).toEqual([false, true]);
  });

  it("finds a balance already under the minimum on this network, skipping our leftovers", () => {
    const classify = (b: OwnWalletBalance) => classifyOwnBalance(b, arbList, NONE, {});
    const small = bal("arb", "USDC", 200_000n);
    const big = bal("arb", "ETH", parseEther("0.01"));
    expect(heldBelowMin([big, small], "arb", classify, () => false)).toEqual({ balance: small, status: { kind: "dust", minUsd: 1 } });
    expect(heldBelowMin([big, small], "op", classify, () => false)).toBeNull();
    expect(heldBelowMin([big, small], "arb", classify, (b) => b === small)).toBeNull();
    expect(heldBelowMin([big], "arb", classify, () => false)).toBeNull();
  });

  it("keeps review and convert rows as they were", () => {
    expect(balanceRow({ kind: "review" })).toBe("review");
    expect(balanceRow({ kind: "convertible", assetId: "x", priceUsd: 1 })).toBe("convert");
    const b = bal("arb", "ETH", parseEther("0.01"));
    expect(shownAmount(b, { kind: "convertible", assetId: "x", priceUsd: 1 })).toBe(spendableAmount(b));
  });
});

describe("canPayGas", () => {
  it("is true for ETH and gas tokens, and for others only when sponsored on that network", () => {
    const usdt0 = tok("op", "USDT0");
    expect(canPayGas("op", tok("op", "ETH"), NONE)).toBe(true);
    expect(canPayGas("op", tok("op", "USDT"), NONE)).toBe(true);
    expect(canPayGas("op", usdt0, NONE)).toBe(false);
    expect(canPayGas("op", usdt0, { eth: [], arb: [usdt0.address!], op: [] })).toBe(false);
    expect(canPayGas("op", usdt0, { eth: [], arb: [], op: [usdt0.address!] })).toBe(true);
  });
});

describe("spendableAmount", () => {
  it("keeps the gas reserve back on ETH only, never below zero", () => {
    expect(spendableAmount({ network: "arb", token: tok("arb", "USDC"), amount: 5n })).toBe(5n);
    expect(spendableAmount({ network: "arb", token: tok("arb", "ETH"), amount: parseEther("0.0002") + 7n })).toBe(7n);
    expect(spendableAmount({ network: "eth", token: tok("eth", "ETH"), amount: parseEther("0.002") + 7n })).toBe(7n);
    expect(spendableAmount({ network: "arb", token: tok("arb", "ETH"), amount: 1n })).toBe(0n);
  });
});

describe("formatTokenAmount", () => {
  it("trims trailing zeros and cuts long fractions", () => {
    expect(formatTokenAmount(50_000_000n, 6)).toBe("50");
    expect(formatTokenAmount(49_820_000n, 6)).toBe("49.82");
    expect(formatTokenAmount(parseEther("0.123456789"), 18)).toBe("0.123456");
  });
});
