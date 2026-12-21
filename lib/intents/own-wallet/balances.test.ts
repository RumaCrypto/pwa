import { describe, expect, it } from "vitest";
import { parseEther } from "viem";
import type { Address } from "viem";
import type { IntentsToken } from "../networks";
import {
  AURORA_FEE_USD,
  CONVERSION_FEE_MARGIN_BPS,
  CONVERSION_GAS_UNITS,
  autoConvertCandidates,
  FALLBACK_GAS_PRICE,
  balanceRow,
  canPayGas,
  canReturnBelowMin,
  classifyBalance,
  classifyOwnBalance,
  estimateConversionGasUsd,
  ethGasReserve,
  formatMinUsd,
  formatTokenAmount,
  heldConvertible,
  isBelowMin,
  minConvertUsd,
  readGasPrices,
  readOwnWalletBalances,
  shownAmount,
  spendableAmount,
  type OwnWalletBalance,
  type Sponsorship,
} from "./balances";
import { OWN_WALLET_TOKENS, type OwnWalletNetwork } from "./config";
import { conversionFloor } from "./run-conversion";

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

const NONE: Sponsorship = { eth: [], arb: [], op: [], bsc: [] };

describe("classifyBalance", () => {
  const reserve = parseEther("0.0005");
  // $0.01 per conversion: minimum $0.10.
  const G = 0.01;
  const opUsdt0 = [...aurora, listed("op", "USDT0", "usdt0-op", tok("op", "USDT0").address)];
  const sponsored: Sponsorship = { eth: [], arb: [], op: [tok("op", "USDT0").address!.toLowerCase() as Address], bsc: [] };
  it("is convertible for a token Pimlico can't charge in only where its transfer is sponsored", () => {
    expect(classifyBalance(bal("op", "USDT0", 5_000_000n), opUsdt0, reserve, sponsored, G)).toEqual({ kind: "convertible", assetId: "usdt0-op", priceUsd: 1 });
    expect(classifyBalance(bal("op", "USDT0", 5_000_000n), opUsdt0, reserve, NONE, G)).toEqual({ kind: "review" });
  });
  it("keeps a sponsored token's USD 1 floor", () => {
    expect(classifyBalance(bal("op", "USDT0", 500_000n), opUsdt0, reserve, sponsored, G)).toEqual({ kind: "below_min", minUsd: expect.closeTo(1, 6), canReturn: false });
  });
  it("keeps an unsponsored token's small balance as dust, never review", () => {
    expect(classifyBalance(bal("op", "USDT0", 300_000n), opUsdt0, reserve, NONE, G)).toMatchObject({ kind: "dust" });
  });
  it("is convertible when Aurora lists it, matched by contract", () => {
    expect(classifyBalance(bal("arb", "USDT0", 50_000_000n), aurora, reserve, NONE, G)).toEqual({ kind: "convertible", assetId: "usdt0-arb", priceUsd: 1 });
  });
  it("needs review when Aurora does not list it on that network", () => {
    expect(classifyBalance(bal("op", "USDT", 80_000_000n), aurora, reserve, NONE, G)).toEqual({ kind: "review" });
  });
  it("is dust, not review, for a tiny unlisted stablecoin balance", () => {
    expect(classifyBalance(bal("op", "USDT", 300_000n), aurora, reserve, NONE, G)).toMatchObject({ kind: "dust" });
  });
  it("treats unlisted ETH as dust under the reserve and review above it", () => {
    expect(classifyBalance(bal("op", "ETH", parseEther("0.0004")), aurora, reserve, NONE, G)).toMatchObject({ kind: "dust" });
    expect(classifyBalance(bal("op", "ETH", parseEther("0.01")), aurora, reserve, NONE, G)).toEqual({ kind: "review" });
  });
  it("subtracts the gas reserve from ETH before valuing", () => {
    expect(classifyBalance(bal("arb", "ETH", parseEther("0.0004")), aurora, reserve, NONE, G)).toMatchObject({ kind: "dust" });
    expect(classifyBalance(bal("arb", "ETH", parseEther("0.01")), aurora, reserve, NONE, G)).toMatchObject({ kind: "convertible", assetId: "eth-arb" });
  });
  it("converts 0.20 USDT0 on Arbitrum at $0.01 of gas, not at $0.05", () => {
    const b = bal("arb", "USDT0", 200_000n);
    expect(classifyBalance(b, aurora, reserve, NONE, 0.01)).toMatchObject({ kind: "convertible" });
    expect(classifyBalance(b, aurora, reserve, NONE, 0.05)).toEqual({ kind: "below_min", minUsd: expect.closeTo(0.53, 6), canReturn: false });
  });
});

describe("minConvertUsd", () => {
  it("is ten times the network cost plus Aurora's fee, on every network", () => {
    expect(minConvertUsd(1)).toBeCloseTo(10.03);
    expect(minConvertUsd(0.05)).toBeCloseTo(0.53);
    // Arbitrum today, ~$0.012 of gas.
    expect(minConvertUsd(0.012)).toBeCloseTo(0.15);
  });
  it("never goes under what Aurora's fee needs to fit the floor's margin", () => {
    // Optimism today, ~$0.0007 of gas: 0.003 / 5% = $0.06.
    expect(minConvertUsd(0.0007)).toBeCloseTo(AURORA_FEE_USD / (Number(CONVERSION_FEE_MARGIN_BPS) / 10_000));
    expect(minConvertUsd(0)).toBeCloseTo(0.06);
  });
  it("keeps USD 1 for sponsored tokens, and is unknown without an estimate", () => {
    expect(minConvertUsd(0.01, true)).toBe(1);
    expect(minConvertUsd(2, true)).toBeCloseTo(20.03);
    expect(minConvertUsd(null)).toBe(Infinity);
  });
  it("lets a balance exactly at the minimum pass the floor on a quote charging the fixed fee", () => {
    const usdc = tok("op", "USDC");
    const amountIn = BigInt(Math.ceil(minConvertUsd(0.0007) * 1e6));
    const amountOut = amountIn - BigInt(AURORA_FEE_USD * 1e6);
    // Aurora's guarantee is the output less our 1% slippage.
    const minAmountOut = (amountOut * 99n) / 100n;
    expect(minAmountOut >= conversionFloor(amountIn, usdc, 1)!).toBe(true);
  });
});

describe("Optimism and Arbitrum at today's gas", () => {
  const list: IntentsToken[] = [
    listed("op", "USDC", "usdc-op", tok("op", "USDC").address!.toLowerCase()),
    listed("arb", "USDC", "usdc-arb", tok("arb", "USDC").address!.toLowerCase()),
  ];
  it("puts Optimism's minimum at $0.06: under it below_min, at it convertible", () => {
    expect(classifyBalance(bal("op", "USDC", 50_000n), list, 0n, NONE, 0.0007)).toEqual({ kind: "below_min", minUsd: expect.closeTo(0.06, 6), canReturn: false });
    expect(classifyBalance(bal("op", "USDC", 60_000n), list, 0n, NONE, 0.0007)).toMatchObject({ kind: "convertible" });
  });
  it("keeps 0.20 USDC on Arbitrum convertible at ~$0.15", () => {
    expect(classifyBalance(bal("arb", "USDC", 200_000n), list, 0n, NONE, 0.012)).toMatchObject({ kind: "convertible" });
    expect(classifyBalance(bal("arb", "USDC", 140_000n), list, 0n, NONE, 0.012)).toMatchObject({ kind: "below_min" });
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
  const tokens = [listed("eth", "ETH", "eth-eth", null, 2000), listed("arb", "ETH", "eth-arb", null, 2000)];
  it("prices the network's conversion gas at Aurora's ETH price", () => {
    // 4 gwei × gas units × $2000
    expect(estimateConversionGasUsd("eth", { gasPrice: 4_000_000_000n, tokens })).toBeCloseTo((Number(4n * CONVERSION_GAS_UNITS.eth) / 1e9) * 2000);
    expect(estimateConversionGasUsd("arb", { gasPrice: 10_000_000n, tokens })).toBeCloseTo((Number(CONVERSION_GAS_UNITS.arb) / 1e11) * 2000);
  });
  it("uses the fallback gas price when none was ever read", () => {
    const fallback = (Number(FALLBACK_GAS_PRICE.arb * CONVERSION_GAS_UNITS.arb) / 1e18) * 2000;
    expect(estimateConversionGasUsd("arb", { gasPrice: null, tokens })).toBeCloseTo(fallback);
    expect(estimateConversionGasUsd("arb", { gasPrice: undefined, tokens })).toBeCloseTo(fallback);
  });
  it("prices ETH from Ethereum's listing when the network has none, and is null without any", () => {
    expect(estimateConversionGasUsd("op", { gasPrice: 1_000_000n, tokens })).toBeCloseTo((Number(CONVERSION_GAS_UNITS.op) / 1e12) * 2000);
    expect(estimateConversionGasUsd("eth", { gasPrice: 1n, tokens: [] })).toBeNull();
  });
});

describe("readGasPrices", () => {
  it("keeps the last good price for a failed read, and null when there never was one", async () => {
    const read = async (network: OwnWalletNetwork) => (network === "arb" ? Promise.reject(new Error("down")) : 7n);
    expect(await readGasPrices(read, { arb: 3n })).toEqual({ eth: 7n, arb: 3n, op: 7n, bsc: 7n });
    expect(await readGasPrices(read, {})).toEqual({ eth: 7n, arb: null, op: 7n, bsc: 7n });
  });
});

describe("classifyBalance on Ethereum", () => {
  const eth: IntentsToken[] = [
    listed("eth", "USDC", "usdc-eth", tok("eth", "USDC").address!.toLowerCase()),
    listed("eth", "ETH", "eth-eth", null, 2000),
  ];
  it("is below the minimum under ten times the gas, convertible over it", () => {
    expect(classifyBalance(bal("eth", "USDC", 15_000_000n), eth, ethGasReserve("eth"), NONE, 2)).toEqual({ kind: "below_min", minUsd: expect.closeTo(20.03, 6), canReturn: true });
    expect(classifyBalance(bal("eth", "USDC", 25_000_000n), eth, ethGasReserve("eth"), NONE, 2)).toEqual({ kind: "convertible", assetId: "usdc-eth", priceUsd: 1 });
    expect(classifyBalance(bal("eth", "USDC", 500_000n), eth, ethGasReserve("eth"), NONE, 2)).toEqual({ kind: "below_min", minUsd: expect.closeTo(20.03, 6), canReturn: false });
  });
  it("never offers to convert without a cost estimate", () => {
    expect(classifyBalance(bal("eth", "USDC", 500_000_000n), eth, ethGasReserve("eth"), NONE, null)).toEqual({ kind: "below_min", minUsd: null, canReturn: true });
  });
  it("values ETH after its 0.002 reserve", () => {
    // 0.0125 ETH less 0.002 = 0.0105 ETH = $21 at $2000
    expect(classifyBalance(bal("eth", "ETH", parseEther("0.0125")), eth, ethGasReserve("eth"), NONE, 2)).toMatchObject({ kind: "convertible" });
    expect(classifyBalance(bal("eth", "ETH", parseEther("0.011")), eth, ethGasReserve("eth"), NONE, 2)).toEqual({ kind: "below_min", minUsd: expect.closeTo(20.03, 6), canReturn: true });
    expect(classifyBalance(bal("eth", "ETH", parseEther("0.0019")), eth, ethGasReserve("eth"), NONE, 2)).toMatchObject({ kind: "dust" });
  });
  it("reads the gas price from the balances read, or falls back", () => {
    // 1 gwei × 250k × $2000 = $0.50 → minimum $5
    expect(classifyOwnBalance(bal("eth", "USDC", 4_000_000n), eth, NONE, { eth: 1_000_000_000n })).toEqual({ kind: "below_min", minUsd: expect.closeTo(5.03, 6), canReturn: true });
    expect(classifyOwnBalance(bal("eth", "USDC", 6_000_000n), eth, NONE, { eth: 1_000_000_000n })).toMatchObject({ kind: "convertible" });
    // 5 gwei fallback → $2.50 → minimum $25
    expect(classifyOwnBalance(bal("eth", "USDC", 20_000_000n), eth, NONE, {})).toEqual({ kind: "below_min", minUsd: expect.closeTo(25.03, 6), canReturn: true });
  });
});

describe("below the minimum is shown, never hidden", () => {
  const arbList: IntentsToken[] = [
    listed("arb", "USDC", "usdc-arb", tok("arb", "USDC").address!.toLowerCase()),
    listed("arb", "ETH", "eth-arb", null, 3000),
  ];
  // 0.1 gwei × 300k × $3000 = $0.09 → minimum $0.90
  const gas = { arb: 100_000_000n };

  it("lists 0.20 USDC on Arbitrum under today's minimum with its whole amount and no return", () => {
    const b = bal("arb", "USDC", 200_000n);
    const status = classifyOwnBalance(b, arbList, NONE, gas);
    expect(status).toMatchObject({ kind: "below_min", canReturn: false });
    expect(isBelowMin(status)).toBe(true);
    expect(balanceRow(status)).toBe("below_min");
    expect(canReturnBelowMin(status)).toBe(false);
    expect(shownAmount(b, status)).toBe(200_000n);
  });

  it("counts ETH under its gas reserve as arrived, shown in full", () => {
    const b = bal("arb", "ETH", parseEther("0.0001"));
    const status = classifyOwnBalance(b, arbList, NONE, gas);
    expect(status).toMatchObject({ kind: "dust" });
    expect(balanceRow(status)).toBe("below_min");
    expect(canReturnBelowMin(status)).toBe(false);
    expect(shownAmount(b, status)).toBe(parseEther("0.0001"));
  });

  it("returns only from USD 1", () => {
    expect(canReturnBelowMin({ kind: "below_min", minUsd: 5, canReturn: true })).toBe(true);
    expect(canReturnBelowMin({ kind: "below_min", minUsd: 5, canReturn: false })).toBe(false);
    expect(canReturnBelowMin({ kind: "dust", minUsd: 5 })).toBe(false);
  });


  it("finds a convertible balance already there on this network, skipping our leftovers", () => {
    // 0.20 USDC on Arbitrum is convertible at today's cost: the screen used to say "waiting".
    const convertible = { kind: "convertible" as const, assetId: "x", priceUsd: 1 };
    const held = bal("arb", "USDC", 200_000n);
    const small = bal("arb", "USDT0", 1_000n);
    const classify = (b: OwnWalletBalance) => (b === small ? ({ kind: "below_min", minUsd: 0.1, canReturn: false } as const) : convertible);
    expect(heldConvertible([small, held], "arb", classify, () => false)).toEqual({ balance: held, status: convertible });
    expect(heldConvertible([small, held], "op", classify, () => false)).toBeNull();
    expect(heldConvertible([small, held], "arb", classify, (b) => b === held)).toBeNull();
    expect(heldConvertible([small], "arb", classify, () => false)).toBeNull();
  });

  it("keeps review and convert rows as they were", () => {
    expect(balanceRow({ kind: "review" })).toBe("review");
    expect(balanceRow({ kind: "convertible", assetId: "x", priceUsd: 1 })).toBe("convert");
    const b = bal("arb", "ETH", parseEther("0.01"));
    expect(shownAmount(b, { kind: "convertible", assetId: "x", priceUsd: 1 })).toBe(spendableAmount(b));
  });
});

describe("autoConvertCandidates", () => {
  const convertible = { kind: "convertible" as const, assetId: "x", priceUsd: 1 };
  it("takes only convertible balances, never our leftovers or skipped ones", () => {
    const leftover = bal("arb", "USDC", 30_000n);
    const deposit = bal("op", "USDC", 5_000_000n);
    const small = bal("arb", "USDT0", 1_000n);
    const classify = (b: OwnWalletBalance) => (b === small ? ({ kind: "below_min", minUsd: 0.1, canReturn: false } as const) : convertible);
    expect(autoConvertCandidates([leftover, deposit, small], classify, (b) => b === leftover)).toEqual([{ balance: deposit, status: convertible }]);
    expect(autoConvertCandidates([leftover, deposit], classify, () => true)).toEqual([]);
  });
});

describe("canPayGas", () => {
  it("is true for ETH and gas tokens, and for others only when sponsored on that network", () => {
    const usdt0 = tok("op", "USDT0");
    expect(canPayGas("op", tok("op", "ETH"), NONE)).toBe(true);
    expect(canPayGas("op", tok("op", "USDT"), NONE)).toBe(true);
    expect(canPayGas("op", usdt0, NONE)).toBe(false);
    expect(canPayGas("op", usdt0, { eth: [], arb: [usdt0.address!], op: [], bsc: [] })).toBe(false);
    expect(canPayGas("op", usdt0, { eth: [], arb: [], op: [usdt0.address!], bsc: [] })).toBe(true);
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
  it("follows the locale, with at least two decimals", () => {
    expect(formatTokenAmount(200_000n, 6, "es")).toBe("0,20");
    expect(formatTokenAmount(200_000n, 6, "en")).toBe("0.20");
    expect(formatTokenAmount(200_000n, 6, "pt")).toBe("0,20");
    expect(formatTokenAmount(1_234_567_891n, 6, "es")).toBe("1.234,567891");
    expect(formatTokenAmount(parseEther("0.0105"), 18, "es")).toBe("0,0105");
    expect(formatTokenAmount(50_000_000n, 6, "en")).toBe("50.00");
  });
  it("shows a USD minimum rounded up to the cent", () => {
    expect(formatMinUsd(0.5, "es")).toBe("0,50");
    expect(formatMinUsd(0.091, "en")).toBe("0.10");
    expect(formatMinUsd(20, "pt")).toBe("20,00");
  });
});

describe("BNB Smart Chain", () => {
  const usdt = tok("bsc", "USDT");
  const usdc = tok("bsc", "USDC");
  const bnb = listed("bsc", "BNB", "bnb", null, 450);
  const list = [listed("bsc", "USDT", "usdt-bsc", usdt.address!.toLowerCase()), listed("bsc", "USDC", "usdc-bsc", usdc.address!.toLowerCase()), bnb];
  const unsponsored: Sponsorship = { eth: [], arb: [], op: [], bsc: [] };

  it("prices gas in BNB, never at ETH's price", () => {
    const eth = listed("eth", "ETH", "eth-eth", null, 3000);
    expect(estimateConversionGasUsd("bsc", { gasPrice: 100_000_000n, tokens: [bnb, eth] })).toBeCloseTo((Number(CONVERSION_GAS_UNITS.bsc) / 1e10) * 450);
    expect(estimateConversionGasUsd("bsc", { gasPrice: 100_000_000n, tokens: [eth] })).toBeNull();
  });

  it("reads 18 decimals: 1 USDT converts, a millionth of one does not", () => {
    expect(classifyOwnBalance(bal("bsc", "USDT", 10n ** 18n), list, unsponsored, { bsc: 60_000_000n })).toMatchObject({ kind: "convertible", assetId: "usdt-bsc" });
    expect(classifyOwnBalance(bal("bsc", "USDT", 10n ** 12n), list, unsponsored, { bsc: 60_000_000n })).toMatchObject({ kind: "below_min" });
  });

  it("converts BNB at its own price, keeping its gas back", () => {
    const gas = { bsc: 60_000_000n };
    const b = bal("bsc", "BNB", parseEther("0.01"));
    expect(classifyOwnBalance(b, list, unsponsored, gas)).toEqual({ kind: "convertible", assetId: "bnb", priceUsd: 450 });
    expect(spendableAmount(b)).toBe(parseEther("0.0098"));
    expect(classifyOwnBalance(bal("bsc", "BNB", parseEther("0.0002")), list, unsponsored, gas)).toMatchObject({ kind: "dust" });
  });

  it("offers USDC only when its gas is sponsored", () => {
    const b = bal("bsc", "USDC", 5n * 10n ** 18n);
    expect(classifyOwnBalance(b, list, unsponsored, { bsc: 60_000_000n })).toEqual({ kind: "review" });
    expect(classifyOwnBalance(b, list, { ...unsponsored, bsc: [usdc.address!] }, { bsc: 60_000_000n })).toMatchObject({ kind: "convertible" });
  });
});
