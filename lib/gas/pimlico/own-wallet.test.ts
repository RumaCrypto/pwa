import { describe, expect, it } from "vitest";
import { encodeFunctionData, erc20Abi, parseAbi, type Address, type Hex } from "viem";
import { USDC_ADDRESS_BASE } from "@/lib/usdc";
import { aaNetworkFrom, ownWalletGas, ownWalletOperation } from "./own-wallet";
import { PIMLICO_PAYMASTER } from "./policy";

const ARB_USDC: Address = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831";
const ARB_USDT0: Address = "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9";
const OP_USDC: Address = "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85";
const OP_USDT: Address = "0x94b008aA00579c1307B0EF2c499aD98a8ce58e58";
const OP_USDT0: Address = "0x01bFF41798a0BcF287b996046Ca68b395DbC1071";
const RECIPIENT: Address = "0x2222222222222222222222222222222222222222";

const SIMPLE_7702 = parseAbi([
  "function execute(address target, uint256 value, bytes data)",
  "function executeBatch((address target, uint256 value, bytes data)[] calls)",
]);
type Call = { target: Address; value?: bigint; data: Hex };
const op = (...calls: Call[]) =>
  calls.length === 1
    ? encodeFunctionData({ abi: SIMPLE_7702, functionName: "execute", args: [calls[0].target, calls[0].value ?? 0n, calls[0].data] })
    : encodeFunctionData({ abi: SIMPLE_7702, functionName: "executeBatch", args: [calls.map((c) => ({ target: c.target, value: c.value ?? 0n, data: c.data }))] });
const transfer = (token: Address, amount = 1_000_000n): Call => ({
  target: token,
  data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [RECIPIENT, amount] }),
});
const approve = (token: Address, spender: Address = PIMLICO_PAYMASTER): Call => ({
  target: token,
  data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, 5_000n] }),
});

describe("ownWalletGas", () => {
  it("pays gas in Pimlico-quoted tokens and sponsors only ERC-20s without a quote", () => {
    const cap = 50_000_000_000_000n; // 0.00005 ETH
    expect(ownWalletGas("arb")).toEqual({ chainId: 42161, gasTokens: [ARB_USDC, ARB_USDT0], sponsoredTokens: [], sponsoredCostCapWei: cap });
    expect(ownWalletGas("op")).toEqual({ chainId: 10, gasTokens: [OP_USDC, OP_USDT], sponsoredTokens: [OP_USDT0], sponsoredCostCapWei: cap });
  });
});

describe("ownWalletOperation", () => {
  const arb = ownWalletGas("arb");
  const opt = ownWalletGas("op");

  it("pays a transfer of a gas token in that token, with or without the paymaster approval", () => {
    expect(ownWalletOperation(op(transfer(ARB_USDC)), arb)).toEqual({ mode: "erc20", token: ARB_USDC, to: RECIPIENT, amount: 1_000_000n });
    expect(ownWalletOperation(op(approve(ARB_USDT0), transfer(ARB_USDT0)), arb)).toEqual({ mode: "erc20", token: ARB_USDT0, to: RECIPIENT, amount: 1_000_000n });
  });

  it("sponsors a single transfer of a token Pimlico cannot charge in", () => {
    expect(ownWalletOperation(op(transfer(OP_USDT0)), opt)).toEqual({ mode: "sponsored", token: OP_USDT0, to: RECIPIENT, amount: 1_000_000n });
  });

  it("refuses an approval next to a sponsored token's transfer", () => {
    expect(ownWalletOperation(op(approve(OP_USDT0), transfer(OP_USDT0)), opt)).toHaveProperty("problem");
  });

  it("refuses Base's USDC, the diamond, or another network's token", () => {
    expect(ownWalletOperation(op(transfer(USDC_ADDRESS_BASE)), arb)).toHaveProperty("problem");
    expect(ownWalletOperation(op(transfer(OP_USDC)), arb)).toHaveProperty("problem");
    expect(ownWalletOperation(op({ target: "0x4cad6eC90e65baBec9335cAd728DDC610c316368", data: "0x12345678" }), arb)).toHaveProperty("problem");
  });

  it("refuses an approval for anyone but the paymaster, or one on another token", () => {
    expect(ownWalletOperation(op(approve(ARB_USDC, RECIPIENT), transfer(ARB_USDC)), arb)).toHaveProperty("problem");
    expect(ownWalletOperation(op(approve(ARB_USDT0), transfer(ARB_USDC)), arb)).toHaveProperty("problem");
  });

  it("refuses anything but approve-then-transfer: other functions, extra calls, value", () => {
    expect(ownWalletOperation(op(approve(ARB_USDC)), arb)).toHaveProperty("problem");
    expect(ownWalletOperation(op(transfer(ARB_USDC), approve(ARB_USDC)), arb)).toHaveProperty("problem");
    expect(ownWalletOperation(op(approve(ARB_USDC), transfer(ARB_USDC), transfer(ARB_USDC)), arb)).toHaveProperty("problem");
    expect(ownWalletOperation(op({ ...transfer(ARB_USDC), value: 1n }), arb)).toHaveProperty("problem");
    expect(ownWalletOperation("0xdeadbeef", arb)).toHaveProperty("problem");
  });
});

describe("aaNetworkFrom", () => {
  it("is Base without a network, whatever the flag", () => {
    expect(aaNetworkFrom(null, false)).toEqual({ network: "base" });
    expect(aaNetworkFrom(null, true)).toEqual({ network: "base" });
  });

  it("selects Arbitrum or Optimism with the flag on", () => {
    expect(aaNetworkFrom("arb", true)).toEqual({ network: "arb" });
    expect(aaNetworkFrom("op", true)).toEqual({ network: "op" });
  });

  it("is a 400 for any other network", () => {
    expect(aaNetworkFrom("base", true)).toEqual({ status: 400 });
    expect(aaNetworkFrom("", true)).toEqual({ status: 400 });
    expect(aaNetworkFrom("eth", true)).toEqual({ status: 400 });
  });

  it("is a 404 for any network with the flag off", () => {
    expect(aaNetworkFrom("arb", false)).toEqual({ status: 404 });
    expect(aaNetworkFrom("eth", false)).toEqual({ status: 404 });
  });
});
