import { describe, expect, it } from "vitest";
import { encodeEventTopics, encodeFunctionData, erc20Abi, pad, parseAbi, toHex, type Address, type Hex } from "viem";
import { transferWithAuthorizationData } from "@/lib/fees/buy-fee-authorization";
import { maxCostInToken, parseTokenQuote, treasuryOf, usdcPaidTo, usdcTransferredBy, withPaymasterApproval, withTransferAmount } from "./erc20";
import type { AaCall } from "./policy";

const USDC: Address = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const PAYMASTER: Address = "0x888888888888Ec68A58AB8094Cc1AD20Ba3D2402";
const USER: Address = "0x1111111111111111111111111111111111111111";
const OTHER: Address = "0x2222222222222222222222222222222222222222";

const op = {
  preVerificationGas: 50_000n,
  callGasLimit: 2_100_000n,
  verificationGasLimit: 100_000n,
  paymasterPostOpGasLimit: 50_000n,
  paymasterVerificationGasLimit: 50_000n,
  maxFeePerGas: 10_000_000n,
};
const quote = { paymaster: PAYMASTER, exchangeRate: 3_000_000_000n, postOpGas: 30_000n };

function transferLog(from: Address, to: Address, value: bigint, address: Address = USDC) {
  return {
    address,
    topics: encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from, to } }) as Hex[],
    data: pad(toHex(value), { size: 32 }),
  };
}

/** Real ERC-20 paymasterData from a Base mainnet operation. */
const MAINNET_ERC20_PAYMASTER_DATA: Hex = "0x020000006b0c951f000000000000833589fcd6edb6e08f4c7c32d4f71b54bda0291300000000000000000000000000004a2e000000000000000000000000000000000000000000000000000000006d1358ee0000000000000000000000000000912c4337ff05c84b9a80ea0a78dbe7b8e102f66d4c08857e1420f184ea23cb3ed7912a1605989d599ef828153328be2c106b7569a2974aab3a7a4a14376c6fff89c8d54e3e0638d1f0e8b04d96ce69340f8aec9f2a4b1c";
const MAINNET_TREASURY: Address = "0x4337ff05c84b9a80ea0a78dbe7b8e102f66d4c08";

describe("treasuryOf", () => {
  it("reads the treasury from real ERC-20 paymaster data", () => {
    expect(treasuryOf(MAINNET_ERC20_PAYMASTER_DATA)).toBe(MAINNET_TREASURY);
  });

  it("is null when the flags byte is not zero", () => {
    expect(treasuryOf(`0x0201${MAINNET_ERC20_PAYMASTER_DATA.slice(6)}`)).toBeNull();
  });

  it("is null for sponsored (mode 0) paymaster data", () => {
    expect(treasuryOf(`0x00${MAINNET_ERC20_PAYMASTER_DATA.slice(4)}`)).toBeNull();
  });

  it("is null when the data is too short to hold a treasury", () => {
    expect(treasuryOf(MAINNET_ERC20_PAYMASTER_DATA.slice(0, 2 + 117 * 2) as Hex)).toBeNull();
  });
});

describe("maxCostInToken", () => {
  it("covers every gas limit plus the postOp at the exchange rate", () => {
    expect(maxCostInToken(op, quote)).toBe(71_400n);
  });
  it("treats missing paymaster limits as zero", () => {
    const { paymasterPostOpGasLimit, paymasterVerificationGasLimit, ...bare } = op;
    void paymasterPostOpGasLimit;
    void paymasterVerificationGasLimit;
    expect(maxCostInToken(bare, quote)).toBe(68_400n);
  });
});

describe("withPaymasterApproval", () => {
  const calls: AaCall[] = [{ to: OTHER, value: 0n, data: "0x1234" }];
  it("prepends one exact approve when the allowance is short", () => {
    const out = withPaymasterApproval(calls, { token: USDC, paymaster: PAYMASTER, amount: 71_400n, allowance: 0n });
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual({
      to: USDC,
      value: 0n,
      data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [PAYMASTER, 71_400n] }),
    });
    expect(out[1]).toBe(calls[0]);
  });
  it("approves 0 first when the token needs a reset", () => {
    const out = withPaymasterApproval(calls, { token: USDC, paymaster: PAYMASTER, amount: 71_400n, allowance: 5n, resetFirst: true });
    expect(out.map((c) => c.data)).toEqual([
      encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [PAYMASTER, 0n] }),
      encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [PAYMASTER, 71_400n] }),
      "0x1234",
    ]);
  });
  it("returns the calls unchanged when the allowance is enough", () => {
    expect(withPaymasterApproval(calls, { token: USDC, paymaster: PAYMASTER, amount: 71_400n, allowance: 71_400n })).toBe(calls);
  });
});

describe("usdcTransferredBy", () => {
  it("counts a USDC transfer and ignores an approve and a diamond call", () => {
    const calls: AaCall[] = [
      { to: USDC, value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [OTHER, 5_000_000n] }) },
      { to: USDC, value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [OTHER, 9n] }) },
      { to: OTHER, value: 0n, data: encodeFunctionData({ abi: parseAbi(["function placeOrder(uint256)"]), functionName: "placeOrder", args: [1n] }) },
    ];
    expect(usdcTransferredBy(calls, USDC)).toBe(5_000_000n);
  });

  describe("with a signed transfer", () => {
    const signed = (from: Address, to: Address = USDC): AaCall => ({
      to,
      value: 0n,
      data: transferWithAuthorizationData({ from, to: OTHER, value: 20_000_000n, validAfter: 0n, validBefore: 1n, nonce: pad("0x1"), signature: "0x1234" }),
    });

    it("counts it when it takes the owner's money, in any case", () => {
      expect(usdcTransferredBy([signed(USER)], USDC, USER.toLowerCase() as Address)).toBe(20_000_000n);
      expect(usdcTransferredBy([signed(USER.toLowerCase() as Address)], USDC, USER)).toBe(20_000_000n);
    });

    it("adds it to plain transfers", () => {
      const plain: AaCall = { to: USDC, value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [OTHER, 5n] }) };
      expect(usdcTransferredBy([plain, signed(USER)], USDC, USER)).toBe(20_000_005n);
    });

    it("ignores another wallet's money, another token, and a call without an owner to compare", () => {
      expect(usdcTransferredBy([signed(OTHER)], USDC, USER)).toBe(0n);
      expect(usdcTransferredBy([signed(USER, OTHER)], USDC, USER)).toBe(0n);
      expect(usdcTransferredBy([signed(USER)], USDC)).toBe(0n);
    });
  });
});

describe("usdcPaidTo", () => {
  it("sums the transfer to the paymaster", () => {
    expect(usdcPaidTo([transferLog(USER, PAYMASTER, 71n)], USER, PAYMASTER, USDC)).toBe(71n);
  });
  it("subtracts a refund", () => {
    const logs = [transferLog(USER, PAYMASTER, 71n), transferLog(PAYMASTER, USER, 21n)];
    expect(usdcPaidTo(logs, USER, PAYMASTER, USDC)).toBe(50n);
  });
  it("ignores other contracts and other parties, and compares addresses case-insensitively", () => {
    const logs = [
      transferLog(USER, PAYMASTER, 9n, OTHER),
      transferLog(OTHER, PAYMASTER, 9n),
      transferLog(USER, PAYMASTER, 30n),
    ];
    expect(usdcPaidTo(logs.map((l) => ({ ...l, address: l.address.toLowerCase() as Address })), USER, PAYMASTER, USDC)).toBe(30n);
  });
  it("never returns below zero", () => {
    expect(usdcPaidTo([transferLog(PAYMASTER, USER, 5n)], USER, PAYMASTER, USDC)).toBe(0n);
  });
});

describe("parseTokenQuote", () => {
  it("reads the first quote of a real Base answer", () => {
    const raw = {
      jsonrpc: "2.0",
      id: 1,
      result: {
        quotes: [
          {
            paymaster: "0x888888888888Ec68A58AB8094Cc1AD20Ba3D2402",
            token: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
            postOpGas: "0x4a2e",
            exchangeRate: "0x6d1c7e2f",
            exchangeRateNativeToUsd: "0x632ac28b",
            balanceSlot: "0x9",
            allowanceSlot: "0xa",
          },
        ],
      },
    };
    expect(parseTokenQuote(raw)).toEqual({ paymaster: PAYMASTER, exchangeRate: 1830583855n, postOpGas: 18990n });
  });
  it("returns null when the quote is missing or malformed", () => {
    expect(parseTokenQuote({ result: { quotes: [] } })).toBeNull();
    expect(parseTokenQuote(null)).toBeNull();
    expect(parseTokenQuote({ result: { quotes: [{ paymaster: "nope", exchangeRate: "0x1", postOpGas: "0x1" }] } })).toBeNull();
    expect(parseTokenQuote({ result: { quotes: [{ paymaster: PAYMASTER, exchangeRate: "zz", postOpGas: "0x1" }] } })).toBeNull();
  });
  it("returns null for an empty hex rate", () => {
    expect(parseTokenQuote({ result: { quotes: [{ paymaster: PAYMASTER, exchangeRate: "0x", postOpGas: "0x1" }] } })).toBeNull();
    expect(parseTokenQuote({ result: { quotes: [{ paymaster: PAYMASTER, exchangeRate: "0x1", postOpGas: "0x" }] } })).toBeNull();
  });
  it("returns null for a zero exchange rate", () => {
    expect(parseTokenQuote({ result: { quotes: [{ paymaster: PAYMASTER, exchangeRate: "0x0", postOpGas: "0x1" }] } })).toBeNull();
  });
});

describe("withTransferAmount", () => {
  const transfer: AaCall = { to: USDC, value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [OTHER, 5_000_000n] }) };

  it("changes only the amount of a transfer of the token", () => {
    const probe = withTransferAmount(transfer, USDC, 1n)!;
    expect(probe.to).toBe(USDC);
    expect(usdcTransferredBy([probe], USDC)).toBe(1n);
    expect(probe.data).toBe(encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [OTHER, 1n] }));
  });

  it("is null for another token or another call", () => {
    expect(withTransferAmount(transfer, OTHER, 1n)).toBeNull();
    const approve: AaCall = { to: USDC, value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [PAYMASTER, 1n] }) };
    expect(withTransferAmount(approve, USDC, 1n)).toBeNull();
  });
});
