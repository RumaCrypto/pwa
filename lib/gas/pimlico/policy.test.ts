import { describe, expect, it } from "vitest";
import { encodeFunctionData, parseAbi, type Address } from "viem";
import { ALLOWED_AA_METHODS, allowedTargets, callGasLimitFor, callsOfUserOperation, sponsorshipProblem } from "./policy";

const DIAMOND = "0x4cad6eC90e65baBec9335cAd728DDC610c316368" as Address;
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" as Address;
const WETH = "0x4200000000000000000000000000000000000006" as Address;

const SIMPLE_7702 = parseAbi([
  "function execute(address target, uint256 value, bytes data)",
  "function executeBatch((address target, uint256 value, bytes data)[] calls)",
]);
const transfer = encodeFunctionData({ abi: parseAbi(["function transfer(address,uint256)"]), functionName: "transfer", args: [DIAMOND, 0n] });
const execute = (to: Address, value = 0n) => encodeFunctionData({ abi: SIMPLE_7702, functionName: "execute", args: [to, value, transfer] });
const batch = (...targets: Address[]) =>
  encodeFunctionData({ abi: SIMPLE_7702, functionName: "executeBatch", args: [targets.map((target) => ({ target, value: 0n, data: transfer }))] });

describe("callsOfUserOperation", () => {
  it("reads a single execute", () => {
    expect(callsOfUserOperation(execute(USDC))).toEqual([{ to: USDC, value: 0n, data: transfer }]);
  });

  it("reads every call of a batch", () => {
    expect(callsOfUserOperation(batch(USDC, DIAMOND))).toHaveLength(2);
  });

  it("does not guess at calldata it does not recognize", () => {
    expect(callsOfUserOperation("0xdeadbeef")).toBeNull();
  });
});

describe("sponsorshipProblem", () => {
  const targets = [DIAMOND, USDC];

  it("allows a call to the diamond", () => {
    expect(sponsorshipProblem(execute(DIAMOND), targets)).toBeNull();
  });

  it("refuses a whole batch when any call goes elsewhere", () => {
    expect(sponsorshipProblem(batch(USDC, WETH), targets)).toBe("Contract not allowed");
  });

  it("refuses calls that move ETH", () => {
    expect(sponsorshipProblem(execute(USDC, 1n), targets)).toBe("Value transfers are not sponsored");
  });

  it("refuses calldata it cannot read", () => {
    expect(sponsorshipProblem("0x", targets)).toBe("Unrecognized call");
  });

  it("compares addresses regardless of case", () => {
    expect(sponsorshipProblem(execute(USDC), [USDC.toLowerCase() as Address])).toBeNull();
  });
});

describe("callGasLimitFor", () => {
  it("gives a diamond call at least what p2p.me's placeOrder needs", () => {
    expect(callGasLimitFor(1_500_000n, [{ to: DIAMOND }], DIAMOND)).toBe(2_100_000n);
  });

  it("adds 30% to a diamond estimate above the floor", () => {
    expect(callGasLimitFor(2_000_000n, [{ to: DIAMOND }], DIAMOND)).toBe(2_600_000n);
  });

  it("adds 30% to anything else", () => {
    expect(callGasLimitFor(50_000n, [{ to: USDC }], DIAMOND)).toBe(65_000n);
  });
});

describe("allowedTargets", () => {
  it("allows the diamond when configured, and USDC", () => {
    expect(allowedTargets({ NEXT_PUBLIC_DIAMOND_ADDRESS: DIAMOND })).toEqual([DIAMOND, USDC]);
  });

  it("allows only USDC without a diamond", () => {
    expect(allowedTargets({})).toEqual([USDC]);
  });
});

describe("ALLOWED_AA_METHODS", () => {
  it("does not let the client use the bundler as a general RPC", () => {
    expect(ALLOWED_AA_METHODS.has("eth_sendRawTransaction")).toBe(false);
    expect(ALLOWED_AA_METHODS.has("pm_getPaymasterData")).toBe(true);
  });
});
