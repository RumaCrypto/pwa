import { describe, expect, it } from "vitest";
import { encodeFunctionData, parseAbi, type Address } from "viem";
import { ALLOWED_AA_METHODS, SIMPLE_7702_IMPLEMENTATION, PIMLICO_PAYMASTER, paymasterModeOf, allowedTargets, diamondAddress, isPayoutDetailsCall, SET_SELL_ORDER_UPI_SELECTOR, callGasLimitFor, callsOfUserOperation, sponsorshipProblem, userOperationShapeProblem } from "./policy";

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

describe("isPayoutDetailsCall", () => {
  const setUpiData = encodeFunctionData({
    abi: parseAbi(["function setSellOrderUpiWithFiat(uint256,string,uint256)"]),
    functionName: "setSellOrderUpiWithFiat",
    args: [1n, "upi", 0n],
  });
  const setUpi = encodeFunctionData({ abi: SIMPLE_7702, functionName: "execute", args: [DIAMOND, 0n, setUpiData] });

  it("derives the selector from the SDK's ABI item", () => {
    expect(SET_SELL_ORDER_UPI_SELECTOR).toBe(setUpiData.slice(0, 10));
  });

  const T = "0x7777777777777777777777777777777777777777" as Address;
  const OTHER = "0x2222222222222222222222222222222222222222" as Address;
  const call = (target: Address, data: `0x${string}`) => ({ target, value: 0n, data });
  const upi = call(DIAMOND, setUpiData);
  const feeTo = (to: Address, amount: bigint) =>
    call(USDC, encodeFunctionData({ abi: parseAbi(["function transfer(address,uint256)"]), functionName: "transfer", args: [to, amount] }));
  const approveTo = (to: Address, amount: bigint) =>
    call(USDC, encodeFunctionData({ abi: parseAbi(["function approve(address,uint256)"]), functionName: "approve", args: [to, amount] }));
  const calls = (...items: ReturnType<typeof call>[]) => encodeFunctionData({ abi: SIMPLE_7702, functionName: "executeBatch", args: [items] });

  it("accepts exactly one setSellOrderUpiWithFiat call to the diamond", () => {
    expect(isPayoutDetailsCall(setUpi, DIAMOND, T)).toBe(true);
    expect(isPayoutDetailsCall(calls(upi), DIAMOND, T)).toBe(true);
    expect(isPayoutDetailsCall(setUpi, null, T)).toBe(false);
    expect(isPayoutDetailsCall(execute(DIAMOND), DIAMOND, T)).toBe(false);
    expect(isPayoutDetailsCall(encodeFunctionData({ abi: SIMPLE_7702, functionName: "execute", args: [DIAMOND, 1n, setUpiData] }), DIAMOND, T)).toBe(false);
  });

  it("accepts it preceded by Ruma's fee to the treasury, and nothing else", () => {
    expect(isPayoutDetailsCall(calls(feeTo(T, 500_000n), upi), DIAMOND, T)).toBe(true);
    expect(isPayoutDetailsCall(calls(feeTo(OTHER, 500_000n), upi), DIAMOND, T)).toBe(false);
    expect(isPayoutDetailsCall(calls(feeTo(T, 0n), upi), DIAMOND, T)).toBe(false);
    expect(isPayoutDetailsCall(calls(upi, feeTo(T, 1n)), DIAMOND, T)).toBe(false);
    expect(isPayoutDetailsCall(calls(feeTo(T, 1n), upi), DIAMOND, null)).toBe(false);
    expect(isPayoutDetailsCall(calls(approveTo(T, 1n), upi), DIAMOND, T)).toBe(false);
    expect(isPayoutDetailsCall(calls(feeTo(T, 1n), feeTo(T, 1n), upi), DIAMOND, T)).toBe(false);
  });
});

describe("diamondAddress", () => {
  it("reads the configured diamond, or null", () => {
    expect(diamondAddress({ NEXT_PUBLIC_DIAMOND_ADDRESS: DIAMOND })).toBe(DIAMOND);
    expect(diamondAddress({ NEXT_PUBLIC_DIAMOND_ADDRESS: "nope" })).toBeNull();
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

describe("userOperationShapeProblem", () => {
  const EP08 = "0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108";
  const op = (extra: Record<string, unknown> = {}) => ({ sender: DIAMOND, callData: "0x", ...extra });

  it("accepts a plain operation on EntryPoint 0.8", () => {
    expect(userOperationShapeProblem(op({ callGasLimit: "0x200b20", maxFeePerGas: "0x80f994" }), EP08)).toBeNull();
  });

  it("refuses any other entry point", () => {
    expect(userOperationShapeProblem(op(), "0x0000000071727De22E5E9d8BAf0edAc6f37da032")).toBe("Entry point not allowed");
  });

  it("refuses deploying code through a factory or initCode", () => {
    expect(userOperationShapeProblem(op({ factory: DIAMOND, factoryData: "0x1234" }), EP08)).toBe("Factory not allowed");
    expect(userOperationShapeProblem(op({ initCode: "0x1234" }), EP08)).toBe("Factory not allowed");
  });

  it("accepts the 7702 factory marker with no data", () => {
    expect(userOperationShapeProblem(op({ factory: "0x7702000000000000000000000000000000000000", factoryData: "0x" }), EP08)).toBeNull();
  });

  it("accepts viem's short 7702 marker, which an already-delegated wallet sends", () => {
    expect(userOperationShapeProblem(op({ factory: "0x7702", factoryData: "0x" }), EP08)).toBeNull();
  });

  it("refuses the short marker with factory data, or a lookalike", () => {
    expect(userOperationShapeProblem(op({ factory: "0x7702", factoryData: "0x1234" }), EP08)).toBe("Factory not allowed");
    expect(userOperationShapeProblem(op({ factory: "0x77021234" }), EP08)).toBe("Factory not allowed");
  });

  it("refuses a delegation to anything but the Simple7702 account, or on another chain", () => {
    const auth = { address: SIMPLE_7702_IMPLEMENTATION, chainId: "0x2105", nonce: "0x0", r: "0x1", s: "0x1", yParity: "0x0" };
    expect(userOperationShapeProblem(op({ eip7702Auth: auth }), EP08)).toBeNull();
    expect(userOperationShapeProblem(op({ eip7702Auth: { ...auth, address: DIAMOND } }), EP08)).toBe("Delegation not allowed");
    expect(userOperationShapeProblem(op({ eip7702Auth: { ...auth, chainId: "0x1" } }), EP08)).toBe("Delegation not allowed");
  });

  it("off Base, accepts a delegation only for that network's chain id", () => {
    const auth = { address: SIMPLE_7702_IMPLEMENTATION, chainId: "0xa4b1", nonce: "0x0", r: "0x1", s: "0x1", yParity: "0x0" };
    expect(userOperationShapeProblem(op({ eip7702Auth: auth }), EP08, 42161)).toBeNull();
    expect(userOperationShapeProblem(op({ eip7702Auth: { ...auth, chainId: "0x2105" } }), EP08, 42161)).toBe("Delegation not allowed");
    expect(userOperationShapeProblem(op({ eip7702Auth: { ...auth, chainId: "0x0" } }), EP08, 42161)).toBe("Delegation not allowed");
    expect(userOperationShapeProblem(op({ eip7702Auth: auth }), EP08)).toBe("Delegation not allowed");
  });

  it("takes per-network ceilings, keeping Base's by default", () => {
    expect(userOperationShapeProblem(op({ preVerificationGas: "0x4c4b40" }), EP08)).toBe("Gas limits too high"); // 5M
    expect(userOperationShapeProblem(op({ preVerificationGas: "0x4c4b40" }), EP08, 10, { preVerificationGas: 10_000_000n })).toBeNull();
    expect(userOperationShapeProblem(op({ preVerificationGas: "0x989681" }), EP08, 10, { preVerificationGas: 10_000_000n })).toBe("Gas limits too high");
  });

  it("refuses inflated gas limits and fees", () => {
    expect(userOperationShapeProblem(op({ callGasLimit: "0x989680" }), EP08)).toBe("Gas limits too high"); // 10M
    expect(userOperationShapeProblem(op({ maxFeePerGas: "0x3b9aca01" }), EP08)).toBe("Fees too high"); // > 1 gwei
  });
});

describe("paymasterModeOf", () => {
  const op = (paymasterData: unknown, paymaster: unknown = PIMLICO_PAYMASTER) => ({ paymaster, paymasterData });
  it("reads the mode from the first byte of paymasterData", () => {
    expect(paymasterModeOf(op("0x00abcd"))).toBe("sponsored");
    expect(paymasterModeOf(op("0x01abcd"))).toBe("sponsored");
    expect(paymasterModeOf(op("0x02abcd"))).toBe("erc20");
    expect(paymasterModeOf(op("0x03abcd"))).toBe("erc20");
    expect(paymasterModeOf(op("0x04abcd"))).toBe("unknown");
  });
  it("compares the paymaster address case-insensitively", () => {
    expect(paymasterModeOf(op("0x00", PIMLICO_PAYMASTER.toLowerCase()))).toBe("sponsored");
  });
  it("is none without a paymaster or with the zero address", () => {
    expect(paymasterModeOf({})).toBe("none");
    expect(paymasterModeOf({ paymaster: "0x0000000000000000000000000000000000000000" })).toBe("none");
  });
  it("is unknown for another paymaster or malformed data", () => {
    expect(paymasterModeOf(op("0x00", WETH))).toBe("unknown");
    expect(paymasterModeOf(op("0x"))).toBe("unknown");
    expect(paymasterModeOf(op(undefined))).toBe("unknown");
    expect(paymasterModeOf(op("0x0"))).toBe("unknown");
    expect(paymasterModeOf(op("zz"))).toBe("unknown");
  });
});
