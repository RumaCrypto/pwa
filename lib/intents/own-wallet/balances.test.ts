import { describe, expect, it } from "vitest";
import { parseEther } from "viem";
import type { Address } from "viem";
import type { IntentsToken } from "../networks";
import { ETH_GAS_RESERVE, canPayGas, classifyBalance, type Sponsorship, formatTokenAmount, readOwnWalletBalances, spendableAmount, type OwnWalletBalance } from "./balances";
import { OWN_WALLET_TOKENS } from "./config";

const owner = "0x1111111111111111111111111111111111111111" as Address;
const arb = OWN_WALLET_TOKENS.arb;
const tok = (network: "arb" | "op", symbol: string) => OWN_WALLET_TOKENS[network].find((t) => t.symbol === symbol)!;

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
const bal = (network: "arb" | "op", symbol: string, amount: bigint): OwnWalletBalance => ({ network, token: tok(network, symbol), amount });

const NONE: Sponsorship = { arb: [], op: [] };

describe("classifyBalance", () => {
  const reserve = parseEther("0.0005");
  const opUsdt0 = [...aurora, listed("op", "USDT0", "usdt0-op", tok("op", "USDT0").address)];
  it("is convertible for a token Pimlico can't charge in only where its transfer is sponsored", () => {
    const sponsored: Sponsorship = { arb: [], op: [tok("op", "USDT0").address!.toLowerCase() as Address] };
    expect(classifyBalance(bal("op", "USDT0", 5_000_000n), opUsdt0, reserve, sponsored)).toEqual({ kind: "convertible", assetId: "usdt0-op", priceUsd: 1 });
    expect(classifyBalance(bal("op", "USDT0", 5_000_000n), opUsdt0, reserve, NONE)).toEqual({ kind: "review" });
  });
  it("keeps an unsponsored token's dust as dust", () => {
    expect(classifyBalance(bal("op", "USDT0", 300_000n), opUsdt0, reserve, NONE)).toEqual({ kind: "dust" });
  });
  it("is convertible when Aurora lists it, matched by contract", () => {
    expect(classifyBalance(bal("arb", "USDT0", 50_000_000n), aurora, reserve, NONE)).toEqual({ kind: "convertible", assetId: "usdt0-arb", priceUsd: 1 });
  });
  it("needs review when Aurora does not list it on that network", () => {
    expect(classifyBalance(bal("op", "USDT", 80_000_000n), aurora, reserve, NONE)).toEqual({ kind: "review" });
  });
  it("is dust, not review, for a tiny unlisted stablecoin balance", () => {
    expect(classifyBalance(bal("op", "USDT", 300_000n), aurora, reserve, NONE)).toEqual({ kind: "dust" });
  });
  it("treats unlisted ETH as dust under the reserve and review above it", () => {
    expect(classifyBalance(bal("op", "ETH", parseEther("0.0004")), aurora, reserve, NONE)).toEqual({ kind: "dust" });
    expect(classifyBalance(bal("op", "ETH", parseEther("0.01")), aurora, reserve, NONE)).toEqual({ kind: "review" });
  });
  it("is dust below the minimum", () => {
    expect(classifyBalance(bal("op", "USDC", 300_000n), aurora, reserve, NONE)).toEqual({ kind: "dust" });
  });
  it("subtracts the gas reserve from ETH before valuing", () => {
    expect(classifyBalance(bal("arb", "ETH", parseEther("0.0004")), aurora, reserve, NONE)).toEqual({ kind: "dust" });
    expect(classifyBalance(bal("arb", "ETH", parseEther("0.01")), aurora, reserve, NONE)).toMatchObject({ kind: "convertible", assetId: "eth-arb" });
  });
});

describe("canPayGas", () => {
  it("is true for ETH and gas tokens, and for others only when sponsored on that network", () => {
    const usdt0 = tok("op", "USDT0");
    expect(canPayGas("op", tok("op", "ETH"), NONE)).toBe(true);
    expect(canPayGas("op", tok("op", "USDT"), NONE)).toBe(true);
    expect(canPayGas("op", usdt0, NONE)).toBe(false);
    expect(canPayGas("op", usdt0, { arb: [usdt0.address!], op: [] })).toBe(false);
    expect(canPayGas("op", usdt0, { arb: [], op: [usdt0.address!] })).toBe(true);
  });
});

describe("spendableAmount", () => {
  it("keeps the gas reserve back on ETH only, never below zero", () => {
    expect(spendableAmount({ network: "arb", token: tok("arb", "USDC"), amount: 5n })).toBe(5n);
    expect(spendableAmount({ network: "arb", token: tok("arb", "ETH"), amount: ETH_GAS_RESERVE + 7n })).toBe(7n);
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
