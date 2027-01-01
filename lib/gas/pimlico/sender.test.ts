import { describe, expect, it, vi } from "vitest";
import { RpcRequestError, decodeFunctionData, encodeEventTopics, encodeFunctionData, erc20Abi, maxUint256, pad, toHex, type Address, type Hex } from "viem";
import { base, optimism } from "viem/chains";
import { transferWithAuthorizationData } from "@/lib/fees/buy-fee-authorization";
import { USDC_ADDRESS_BASE } from "@/lib/usdc";
import type { GasMode } from "./gas-mode";
import { usdcTransferredBy } from "./erc20";
import type { AaCall } from "./policy";
import {
  NotEnoughUsdcForGas,
  SigningFailed,
  SIMPLE_7702_IMPLEMENTATION,
  SponsoredOutcomeUnknown,
  SponsorshipRefused,
  chargeOf,
  createPimlicoSender,
  needsDelegation,
  prepareGasOperation,
  priceGasOperation,
  rejectedByBundler,
  tokenQuoteRequest,
  waitForSponsoredReceipt,
  type GasLimits,
  type PrepareDeps,
} from "./sender";

/** A transfer `from` signed, as a request link sends it. */
const signedTransfer = (from: Address, value: bigint): AaCall => ({
  to: USDC_ADDRESS_BASE,
  value: 0n,
  data: transferWithAuthorizationData({
    from, to: "0x2222222222222222222222222222222222222222", value, validAfter: 0n, validBefore: 1n, nonce: pad("0x1"), signature: "0x1234",
  }),
});

type PrepareArgs = { calls: AaCall[]; authorization?: { chainId: number; nonce: number } };
/** Records every bundler `prepareUserOperation`; `failWhen` makes a matching one fail simulation. */
const bundlerStub = vi.hoisted(() => ({ prepareCalls: [] as PrepareArgs[], request: undefined as unknown, failWhen: (_: PrepareArgs): boolean => false, config: undefined as unknown, sign: async (): Promise<string> => "0x", sent: 0 }));

vi.mock("viem/account-abstraction", async (importOriginal) => ({
  ...(await importOriginal<typeof import("viem/account-abstraction")>()),
  createPaymasterClient: () => ({}),
  toSimple7702SmartAccount: async () => ({ encodeCalls: async () => "0x", getNonce: async () => 0n, entryPoint: { address: "0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108" }, signUserOperation: () => bundlerStub.sign() }),
  createBundlerClient: (config: unknown) => (bundlerStub.config = config, {
    request: (args: unknown) => (bundlerStub.request as (a: unknown) => unknown)(args),
    sendUserOperation: async () => {
      bundlerStub.sent += 1;
      throw new Error("request timed out");
    },
    estimateUserOperationGas: async () => ({ callGasLimit: 100_000n, verificationGasLimit: 100_000n, preVerificationGas: 50_000n }),
    prepareUserOperation: async (args: PrepareArgs) => {
      bundlerStub.prepareCalls.push(args);
      if (bundlerStub.failWhen(args)) throw new Error("AA50 postOp reverted");
      return { callGasLimit: 100_000n, verificationGasLimit: 100_000n, preVerificationGas: 50_000n, maxFeePerGas: 10_000_000n, maxPriorityFeePerGas: 1_000_000n };
    },
  }),
}));

describe("chargeOf", () => {
  const OWNER: Address = "0x1111111111111111111111111111111111111111";
  const TREASURY: Address = "0x4337ff05c84b9a80ea0a78dbe7b8e102f66d4c08";
  const PAYMASTER: Address = "0x888888888888Ec68A58AB8094Cc1AD20Ba3D2402";
  const DATA: Hex = "0x020000006b0c951f000000000000833589fcd6edb6e08f4c7c32d4f71b54bda0291300000000000000000000000000004a2e000000000000000000000000000000000000000000000000000000006d1358ee0000000000000000000000000000912c4337ff05c84b9a80ea0a78dbe7b8e102f66d4c08857e1420f184ea23cb3ed7912a1605989d599ef828153328be2c106b7569a2974aab3a7a4a14376c6fff89c8d54e3e0638d1f0e8b04d96ce69340f8aec9f2a4b1c";
  const log = (from: Address, to: Address, value: bigint) => ({
    address: USDC_ADDRESS_BASE,
    topics: encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from, to } }) as Hex[],
    data: pad(toHex(value), { size: 32 }),
  });

  it("charges the USDC that went to the treasury named in the paymaster data, not to the paymaster", () => {
    const logs = [log(OWNER, TREASURY, 12_345n), log(OWNER, PAYMASTER, 999n)];
    expect(chargeOf("erc20", DATA, logs, OWNER, USDC_ADDRESS_BASE)).toEqual({ kind: "paid", usdc: 12_345n });
  });

  it("has no charge when the paymaster data names no treasury", () => {
    expect(chargeOf("erc20", "0x00aa", [log(OWNER, TREASURY, 1n)], OWNER, USDC_ADDRESS_BASE)).toBeNull();
    expect(chargeOf("erc20", undefined, [log(OWNER, TREASURY, 1n)], OWNER, USDC_ADDRESS_BASE)).toBeNull();
  });

  it("charges in the gas token it is given, ignoring other tokens' transfers", () => {
    const ARB_USDT0: Address = "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9";
    const logs = [log(OWNER, TREASURY, 12_345n), { ...log(OWNER, TREASURY, 777n), address: ARB_USDT0 }];
    expect(chargeOf("erc20", DATA, logs, OWNER, ARB_USDT0)).toEqual({ kind: "paid", usdc: 777n });
  });

  it("is free in sponsored mode", () => {
    expect(chargeOf("sponsored", undefined, [], OWNER, USDC_ADDRESS_BASE)).toEqual({ kind: "free" });
  });
});

describe("needsDelegation", () => {
  it("asks for a 7702 authorization when the wallet has no code", () => {
    expect(needsDelegation(undefined)).toBe(true);
    expect(needsDelegation("0x")).toBe(true);
  });

  it("re-delegates a wallet pointing at another implementation, such as Privy's Kernel", () => {
    expect(needsDelegation("0xef0100d6cedde84be40893d153be9d467cd6ad37875b28")).toBe(true);
  });

  it("does not ask again once the wallet points at the Simple7702 account", () => {
    expect(needsDelegation(`0xef0100${SIMPLE_7702_IMPLEMENTATION.slice(2).toLowerCase()}`)).toBe(false);
  });
});

describe("rejectedByBundler", () => {
  const rpc = (code: number) =>
    new Error("send failed", { cause: new RpcRequestError({ body: {}, error: { code, message: "x" }, url: "x" }) });

  it("is true for codes that mean the operation was refused before it went out", () => {
    expect(rejectedByBundler(rpc(-32500))).toBe(true); // ERC-7769 validation
    expect(rejectedByBundler(rpc(-32001))).toBe(true); // Ruma's proxy refused it
    expect(rejectedByBundler(rpc(-32602))).toBe(true);
  });

  it("is false for codes that say nothing about whether it went out", () => {
    expect(rejectedByBundler(rpc(-32603))).toBe(false);
    expect(rejectedByBundler(rpc(-32098))).toBe(false); // proxy: outcome unknown
  });

  it("is false for a network failure, where the operation may have gone out", () => {
    expect(rejectedByBundler(new Error("fetch failed", { cause: new TypeError("network error") }))).toBe(false);
  });
});

describe("waitForSponsoredReceipt", () => {
  const HASH = "0xop" as const;
  const clock = () => {
    let t = 0;
    return { now: () => t, sleep: async (ms: number) => void (t += ms) };
  };

  it("keeps polling through transient errors until the receipt arrives", async () => {
    let calls = 0;
    const getReceipt = async () => {
      calls += 1;
      if (calls === 1) throw new Error("429 Too Many Requests");
      if (calls === 2) return null;
      return { success: true, receipt: { transactionHash: "0xtx" as const }, logs: [] };
    };
    expect(await waitForSponsoredReceipt(getReceipt, HASH, { timeoutMs: 60_000, intervalMs: 2_000, ...clock() })).toEqual({ transactionHash: "0xtx", logs: [] });
    expect(calls).toBe(3);
  });

  it("reports outcome unknown without a charge, with its hash, when time runs out", async () => {
    const error = await waitForSponsoredReceipt(async () => null, HASH, { timeoutMs: 10_000, intervalMs: 2_000, ...clock() }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SponsoredOutcomeUnknown);
    expect((error as Error).message).toContain(HASH);
  });

  it("reports a reverted operation as a failure", async () => {
    const getReceipt = async () => ({ success: false, receipt: { transactionHash: "0xtx" as const }, logs: [] });
    await expect(waitForSponsoredReceipt(getReceipt, HASH, { timeoutMs: 10_000, intervalMs: 2_000, ...clock() })).rejects.toThrow(/reverted/);
  });
});

describe("prepareGasOperation", () => {
  const PAYMASTER: Address = "0x888888888888Ec68A58AB8094Cc1AD20Ba3D2402";
  const RECIPIENT: Address = "0x2222222222222222222222222222222222222222";
  const QUOTE = { paymaster: PAYMASTER, exchangeRate: 3_000_000_000n, postOpGas: 30_000n };
  const ESTIMATE = { callGasLimit: 100_000n, verificationGasLimit: 100_000n, preVerificationGas: 50_000n };
  const transfer = (amount: bigint): AaCall => ({
    to: USDC_ADDRESS_BASE,
    value: 0n,
    data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [RECIPIENT, amount] }),
  });
  const approvalOf = (call: AaCall) => {
    const { functionName, args } = decodeFunctionData({ abi: erc20Abi, data: call.data });
    return functionName === "approve" ? { spender: args[0], amount: args[1] } : null;
  };

  /** Fake deps: the bundler's prepare echoes the limits it was given, or a fixed estimate. */
  function fakeDeps(overrides: Partial<PrepareDeps> & { modes?: GasMode[] } = {}) {
    const modes = [...(overrides.modes ?? ["sponsored"])];
    const prepareCalls: { calls: AaCall[]; limits?: GasLimits }[] = [];
    const deps: PrepareDeps = {
      diamond: null,
      token: USDC_ADDRESS_BASE,
      getMode: vi.fn(async () => (modes.length > 1 ? modes.shift()! : modes[0])),
      getQuote: vi.fn(async () => QUOTE),
      estimate: vi.fn(async () => ESTIMATE),
      prepare: vi.fn(async (calls: AaCall[], limits?: GasLimits) => {
        prepareCalls.push({ calls, limits });
        return {
          ...ESTIMATE,
          paymasterVerificationGasLimit: 40_000n,
          paymasterPostOpGasLimit: 40_000n,
          maxFeePerGas: 10_000_000n,
          maxPriorityFeePerGas: 1_000_000n,
          ...limits,
          calls,
        };
      }),
      allowance: vi.fn(async () => 0n),
      balance: vi.fn(async () => 50_000_000n),
      maxFeePerGas: vi.fn(async () => 5_000_000n),
      ...overrides,
    };
    return { deps, prepareCalls };
  }

  it("prepares a sponsored operation without an approval while free operations remain", async () => {
    const { deps, prepareCalls } = fakeDeps();
    const call = transfer(1_000_000n);
    const { mode, quote } = await prepareGasOperation(deps, [call]);
    expect(mode).toBe("sponsored");
    expect(quote).toBeNull();
    expect(prepareCalls).toHaveLength(1);
    expect(prepareCalls[0].calls).toEqual([call]);
    expect(prepareCalls[0].limits?.callGasLimit).toBe(130_000n);
    expect(deps.getQuote).not.toHaveBeenCalled();
  });

  it("prices an erc20 operation with one prepare, at the approval a full prepare would make", async () => {
    const full = fakeDeps({ modes: ["erc20"] });
    await prepareGasOperation(full.deps, [transfer(1n)]);
    const approved = approvalOf(full.prepareCalls[1].calls[0])?.amount;

    const { deps, prepareCalls } = fakeDeps({ modes: ["erc20"] });
    await expect(priceGasOperation(deps, [transfer(1n)])).resolves.toBe(approved);
    expect(prepareCalls).toHaveLength(1);
    expect(deps.allowance).not.toHaveBeenCalled();
  });

  it("prices a sponsored operation at nothing, without estimating it", async () => {
    const { deps, prepareCalls } = fakeDeps();
    await expect(priceGasOperation(deps, [transfer(1n)])).resolves.toBe(0n);
    expect(prepareCalls).toHaveLength(0);
    expect(deps.estimate).not.toHaveBeenCalled();
  });

  it("says how much gas is needed when the wallet cannot pay it", async () => {
    const { deps } = fakeDeps({ modes: ["erc20"], balance: vi.fn(async () => 5n) });
    await expect(priceGasOperation(deps, [transfer(1n)])).rejects.toBeInstanceOf(NotEnoughUsdcForGas);
  });

  it("prepends an exact USDC approval in erc20 mode", async () => {
    const { deps, prepareCalls } = fakeDeps({ modes: ["erc20"] });
    const call = transfer(1_000_000n);
    const { mode, quote } = await prepareGasOperation(deps, [call]);
    expect(mode).toBe("erc20");
    expect(quote).toEqual(QUOTE);
    expect(deps.estimate).not.toHaveBeenCalled();

    // The estimate pass approves the maximum; the final operation approves exactly the cost.
    expect(approvalOf(prepareCalls[0].calls[0])).toEqual({ spender: PAYMASTER, amount: maxUint256 });
    const final = prepareCalls[1];
    // Padded call gas: (130_000 + 100_000 + 50_000 + 40_000 + 40_000 + 30_000) × 0.01 gwei × rate / 1e18.
    const cost = (390_000n * 10_000_000n * 3_000_000_000n) / 10n ** 18n;
    expect(approvalOf(final.calls[0])).toEqual({ spender: PAYMASTER, amount: cost });
    expect(final.calls[0].to).toBe(USDC_ADDRESS_BASE);
    expect(final.calls[1]).toEqual(call);
    expect(final.limits).toMatchObject({ callGasLimit: 130_000n, maxFeePerGas: 10_000_000n, maxPriorityFeePerGas: 1_000_000n });
  });

  it("approves and judges the balance in the gas token it is given", async () => {
    const ARB_USDC: Address = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831";
    const { deps, prepareCalls } = fakeDeps({ modes: ["erc20"], token: ARB_USDC, balance: vi.fn(async () => 1_000_000n) });
    const call = { ...transfer(1_000_000n), to: ARB_USDC };
    // The whole balance is being sent, so nothing is left for gas.
    await expect(prepareGasOperation(deps, [call])).rejects.toBeInstanceOf(NotEnoughUsdcForGas);
    expect(prepareCalls[0].calls[0].to).toBe(ARB_USDC);
  });

  it("resets the approval to 0 first in both passes when the token needs it", async () => {
    const { deps, prepareCalls } = fakeDeps({ modes: ["erc20"], resetApproval: true, allowance: vi.fn(async () => 7n) });
    const call = transfer(1_000_000n);
    await prepareGasOperation(deps, [call]);
    for (const { calls } of prepareCalls) {
      expect(calls).toHaveLength(3);
      expect(approvalOf(calls[0])).toEqual({ spender: PAYMASTER, amount: 0n });
      expect(calls[2]).toEqual(call);
    }
  });

  it("skips the approval when the allowance already covers the cost", async () => {
    const { deps, prepareCalls } = fakeDeps({ modes: ["erc20"], allowance: vi.fn(async () => maxUint256) });
    const call = transfer(1_000_000n);
    await prepareGasOperation(deps, [call]);
    expect(prepareCalls[1].calls).toEqual([call]);
    expect(deps.allowance).toHaveBeenCalledWith(PAYMASTER);
  });

  it("refuses before signing when the transfer leaves too little USDC for gas", async () => {
    const { deps, prepareCalls } = fakeDeps({ modes: ["erc20"], balance: vi.fn(async () => 1_000_000n) });
    const error = await prepareGasOperation(deps, [transfer(1_000_000n)]).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotEnoughUsdcForGas);
    expect((error as NotEnoughUsdcForGas).neededUsdc).toBe((390_000n * 10_000_000n * 3_000_000_000n) / 10n ** 18n);
    expect(prepareCalls).toHaveLength(1); // the estimate pass only
  });

  it("sets aside what the owner's signed transfer moves", async () => {
    const owner: Address = "0x1111111111111111111111111111111111111111";
    const { deps } = fakeDeps({ modes: ["erc20"], owner, balance: vi.fn(async () => 1_000_000n) });
    await expect(prepareGasOperation(deps, [signedTransfer(owner, 1_000_000n)])).rejects.toBeInstanceOf(NotEnoughUsdcForGas);
    await expect(prepareGasOperation(deps, [signedTransfer(RECIPIENT, 1_000_000n)])).resolves.toMatchObject({ mode: "erc20" });
  });

  it("refuses before signing when the erc20 estimate fails on a low balance", async () => {
    const { deps } = fakeDeps({
      modes: ["erc20"],
      balance: vi.fn(async () => 1_000_000n),
      prepare: vi.fn(async () => Promise.reject(new Error("UserOperation reverted during simulation"))),
    });
    const error = await prepareGasOperation(deps, [transfer(1_000_000n)]).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotEnoughUsdcForGas);
    expect((error as NotEnoughUsdcForGas).neededUsdc).toBe(((3_000_000n + 30_000n) * 5_000_000n * 3_000_000_000n) / 10n ** 18n);
    // The whole send, then the probe that could not be estimated either.
    expect(deps.prepare).toHaveBeenCalledTimes(2);
  });

  it("asks for the real cost, not the 3M-gas bound, when the whole balance cannot pay", async () => {
    // Arbitrum, 0.20 USDC: the whole-balance send fails simulation (AA50). The bound
    // asked 0.1286 USDC and left 0.0457 to convert, under Aurora's quote floor.
    const { deps } = fakeDeps({ modes: ["erc20"], balance: vi.fn(async () => 1_000_000n) });
    const echo = deps.prepare;
    deps.prepare = vi.fn(async (calls: AaCall[], limits?: GasLimits) => {
      const sent = usdcTransferredBy(calls, USDC_ADDRESS_BASE);
      if (sent === 1_000_000n) throw new Error("AA50 postOp reverted");
      return echo(calls, limits);
    });
    const error = await prepareGasOperation(deps, [transfer(1_000_000n)]).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotEnoughUsdcForGas);
    // The same limits as an operation that can pay (see "leaves too little USDC" above).
    expect((error as NotEnoughUsdcForGas).neededUsdc).toBe((390_000n * 10_000_000n * 3_000_000_000n) / 10n ** 18n);
  });

  it("calls a failed erc20 estimate a refusal when a send that can pay estimates fine and the balance covers it", async () => {
    const cause = new Error("UserOperation reverted during simulation");
    const { deps } = fakeDeps({ modes: ["erc20"] });
    const echo = deps.prepare;
    deps.prepare = vi.fn(async (calls: AaCall[], limits?: GasLimits) => {
      if (usdcTransferredBy(calls, USDC_ADDRESS_BASE) === 1_000_000n) throw cause;
      return echo(calls, limits);
    });
    const error = await prepareGasOperation(deps, [transfer(1_000_000n)]).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SponsorshipRefused);
    expect((error as Error).cause).toBe(cause);
  });

  it("calls a failed erc20 estimate a refusal when the balance covers the gas", async () => {
    const cause = new Error("UserOperation reverted during simulation");
    const { deps } = fakeDeps({ modes: ["erc20"], prepare: vi.fn(async () => Promise.reject(cause)) });
    const error = await prepareGasOperation(deps, [transfer(1_000_000n)]).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SponsorshipRefused);
    expect((error as Error).cause).toBe(cause);
  });

  it("refuses when the paymaster's own gas limits would cost more than the approval", async () => {
    const { deps, prepareCalls } = fakeDeps({ modes: ["erc20"] });
    const echo = deps.prepare;
    deps.prepare = vi.fn(async (calls: AaCall[], limits?: GasLimits) => {
      const op = await echo(calls, limits);
      return limits ? { ...op, paymasterVerificationGasLimit: 400_000n } : op;
    });
    await expect(prepareGasOperation(deps, [transfer(1_000_000n)])).rejects.toBeInstanceOf(SponsorshipRefused);
    expect(prepareCalls).toHaveLength(2);
  });

  it("asks for the gas mode of this call, so the proxy can always sponsor payout details", async () => {
    const { deps } = fakeDeps();
    const call = transfer(1_000_000n);
    await prepareGasOperation(deps, [call]);
    expect(deps.getMode).toHaveBeenCalledWith([call]);
  });

  it("prepares several calls as one operation, in order", async () => {
    const { deps, prepareCalls } = fakeDeps();
    const calls = [transfer(100_000n), transfer(1_000_000n)];
    await prepareGasOperation(deps, calls);
    expect(deps.getMode).toHaveBeenCalledWith(calls);
    expect(deps.estimate).toHaveBeenCalledWith(calls);
    expect(prepareCalls[0].calls).toEqual(calls);
  });

  it("puts the paymaster approval before all the calls in erc20 mode", async () => {
    const { deps, prepareCalls } = fakeDeps({ modes: ["erc20"] });
    const calls = [transfer(100_000n), transfer(1_000_000n)];
    await prepareGasOperation(deps, calls);
    const last = prepareCalls[prepareCalls.length - 1].calls;
    expect(approvalOf(last[0])?.spender).toBe(PAYMASTER);
    expect(last.slice(1)).toEqual(calls);
  });

  it("refuses erc20 mode when there is no USDC quote", async () => {
    const { deps } = fakeDeps({ modes: ["erc20"], getQuote: vi.fn(async () => null) });
    await expect(prepareGasOperation(deps, [transfer(1n)])).rejects.toThrow(new SponsorshipRefused("USDC gas is not available"));
    expect(deps.prepare).not.toHaveBeenCalled();
  });

  it("retries once in erc20 mode after a sponsored refusal", async () => {
    const { deps } = fakeDeps({
      modes: ["sponsored", "erc20"],
      estimate: vi.fn(async () => Promise.reject(new SponsorshipRefused("sponsorshipPolicy limit reached"))),
    });
    const { mode } = await prepareGasOperation(deps, [transfer(1_000_000n)]);
    expect(mode).toBe("erc20");
    expect(deps.getMode).toHaveBeenCalledTimes(2);
  });

  it("does not retry a second time", async () => {
    const { deps } = fakeDeps({
      modes: ["sponsored"],
      estimate: vi.fn(async () => Promise.reject(new SponsorshipRefused("sponsorshipPolicy limit reached"))),
    });
    await expect(prepareGasOperation(deps, [transfer(1_000_000n)])).rejects.toBeInstanceOf(SponsorshipRefused);
    expect(deps.getMode).toHaveBeenCalledTimes(2);
    expect(deps.estimate).toHaveBeenCalledTimes(2);
  });
});

describe("tokenQuoteRequest", () => {
  const OP_USDT0: Address = "0x01bFF41798a0BcF287b996046Ca68b395DbC1071";

  it("asks for the gas token's quote on the sender's chain", () => {
    expect(tokenQuoteRequest(optimism, OP_USDT0)).toEqual({
      method: "pimlico_getTokenQuotes",
      params: [{ tokens: [OP_USDT0] }, "0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108", "0xa"],
    });
  });

  it("keeps Base's request as it was", () => {
    expect(tokenQuoteRequest(base, USDC_ADDRESS_BASE).params).toEqual([{ tokens: [USDC_ADDRESS_BASE] }, "0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108", "0x2105"]);
  });
});

describe("createPimlicoSender", () => {
  const OWNER: Address = "0x1111111111111111111111111111111111111111";
  const PAYMASTER: Address = "0x888888888888Ec68A58AB8094Cc1AD20Ba3D2402";
  const RECIPIENT: Address = "0x2222222222222222222222222222222222222222";
  const send = (amount: bigint): AaCall => ({
    to: USDC_ADDRESS_BASE,
    value: 0n,
    data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [RECIPIENT, amount] }),
  });

  it("prices the gas probe with the first-time 7702 authorization and the paymaster approval", async () => {
    bundlerStub.prepareCalls.length = 0;
    bundlerStub.request = async ({ method }: { method: string }) =>
      method === "ruma_getGasMode"
        ? { mode: "erc20" }
        : { quotes: [{ paymaster: PAYMASTER, exchangeRate: toHex(3_000_000_000n), postOpGas: toHex(30_000n) }] };
    // The whole balance is sent: that prepare fails simulation, so the probe prices one unit.
    bundlerStub.failWhen = ({ calls }) => usdcTransferredBy(calls, USDC_ADDRESS_BASE) === 1_000_000n;
    const client = {
      getCode: vi.fn(async () => "0x"),
      getTransactionCount: vi.fn(async () => 7),
      readContract: vi.fn(async () => 1_000_000n), // the balance; the allowance is never reached
      estimateFeesPerGas: vi.fn(async () => ({ maxFeePerGas: 5_000_000n })),
    };
    const signAuthorization = vi.fn(async ({ chainId, nonce }: { chainId: number; nonce: number }) => ({ chainId, nonce, r: "0x01" as Hex, s: "0x02" as Hex, yParity: 0 }));
    const sender = createPimlicoSender({
      owner: { address: OWNER } as never,
      client: client as never,
      chain: base,
      gasToken: USDC_ADDRESS_BASE,
      rpcUrl: "http://localhost/api/aa/rpc",
      getToken: async () => null,
      signAuthorization,
      diamond: null,
    });

    await expect(sender([send(1_000_000n)])).rejects.toBeInstanceOf(NotEnoughUsdcForGas);

    expect(client.getCode).toHaveBeenCalled();
    expect(signAuthorization).toHaveBeenCalledWith(expect.objectContaining({ contractAddress: SIMPLE_7702_IMPLEMENTATION, chainId: base.id }));
    const [real, probe] = bundlerStub.prepareCalls;
    expect(bundlerStub.prepareCalls).toHaveLength(2);
    expect(real.authorization).toMatchObject({ chainId: base.id, nonce: 7 });
    expect(usdcTransferredBy(probe.calls, USDC_ADDRESS_BASE)).toBe(1n);
    expect(probe.authorization).toMatchObject({ chainId: base.id, nonce: 7 });
    const approve = decodeFunctionData({ abi: erc20Abi, data: probe.calls[0].data });
    expect(approve.functionName).toBe("approve");
    expect(approve.args).toEqual([PAYMASTER, maxUint256]);
  });

  it("knows a signed transfer spends the wallet's own USDC", async () => {
    bundlerStub.request = async ({ method }: { method: string }) =>
      method === "ruma_getGasMode"
        ? { mode: "erc20" }
        : { quotes: [{ paymaster: PAYMASTER, exchangeRate: toHex(3_000_000_000n), postOpGas: toHex(30_000n) }] };
    bundlerStub.failWhen = () => false;
    const sender = createPimlicoSender({
      owner: { address: OWNER } as never,
      client: { getCode: async () => "0x", getTransactionCount: async () => 7, readContract: async () => 1_000_000n } as never,
      chain: base,
      gasToken: USDC_ADDRESS_BASE,
      rpcUrl: "http://localhost/api/aa/rpc",
      getToken: async () => null,
      signAuthorization: async ({ chainId, nonce }) => ({ chainId, nonce, r: "0x01", s: "0x02", yParity: 0 }) as never,
      diamond: null,
    });
    await expect(sender([signedTransfer(OWNER, 1_000_000n)])).rejects.toBeInstanceOf(NotEnoughUsdcForGas);
  });

  describe("when a signature fails", () => {
    const rejected = Object.assign(new Error("The user rejected the request."), { code: 4001 });
    const sender = (signAuthorization: () => Promise<never>, code: Hex = "0x") => {
      bundlerStub.request = async () => ({ mode: "sponsored" });
      bundlerStub.sent = 0;
      return createPimlicoSender({
        owner: { address: OWNER } as never,
        client: { getCode: async () => code, getTransactionCount: async () => 7 } as never,
        chain: base,
        gasToken: USDC_ADDRESS_BASE,
        rpcUrl: "http://localhost/api/aa/rpc",
        getToken: async () => null,
        signAuthorization,
        diamond: null,
      });
    };
    const DELEGATED: Hex = `0xef0100${SIMPLE_7702_IMPLEMENTATION.slice(2).toLowerCase()}` as Hex;
    const unused = async () => Promise.reject(new Error("not asked"));

    it("types the operation's, with the same message, code and cause, and sends nothing", async () => {
      bundlerStub.sign = async () => Promise.reject(rejected);
      const error = await sender(unused, DELEGATED)([send(1n)]).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(SigningFailed);
      expect(error).toMatchObject({ message: rejected.message, code: 4001, cause: rejected });
      expect(bundlerStub.sent).toBe(0);
    });

    it("types the delegation's inside the refusal other flows know", async () => {
      const error = (await sender(async () => Promise.reject(rejected))([send(1n)]).catch((e: unknown) => e)) as Error;
      expect(error).toBeInstanceOf(SponsorshipRefused);
      expect(error.message).toBe(rejected.message);
      expect(error.cause).toBeInstanceOf(SigningFailed);
      expect((error.cause as Error).cause).toBe(rejected);
      expect(bundlerStub.sent).toBe(0);
    });

    it("does not type a failure to send", async () => {
      bundlerStub.sign = async () => "0x";
      const error = await sender(unused, DELEGATED)([send(1n)]).catch((e: unknown) => e);
      expect(error).not.toBeInstanceOf(SigningFailed);
      expect(bundlerStub.sent).toBe(1);
    });
  });

  it("reports pricing before it finds the wallet short of gas", async () => {
    bundlerStub.prepareCalls.length = 0;
    bundlerStub.request = async ({ method }: { method: string }) =>
      method === "ruma_getGasMode"
        ? { mode: "erc20" }
        : { quotes: [{ paymaster: PAYMASTER, exchangeRate: toHex(3_000_000_000n), postOpGas: toHex(30_000n) }] };
    bundlerStub.failWhen = ({ calls }) => usdcTransferredBy(calls, USDC_ADDRESS_BASE) === 1_000_000n;
    const client = {
      getCode: vi.fn(async () => "0x"),
      getTransactionCount: vi.fn(async () => 7),
      readContract: vi.fn(async () => 1_000_000n),
      estimateFeesPerGas: vi.fn(async () => ({ maxFeePerGas: 5_000_000n })),
    };
    const sender = createPimlicoSender({
      owner: { address: OWNER } as never,
      client: client as never,
      chain: base,
      gasToken: USDC_ADDRESS_BASE,
      rpcUrl: "http://localhost/api/aa/rpc",
      getToken: async () => null,
      signAuthorization: vi.fn(async ({ chainId, nonce }: { chainId: number; nonce: number }) => ({ chainId, nonce, r: "0x01" as Hex, s: "0x02" as Hex, yParity: 0 })),
      diamond: null,
    });
    const onStage = vi.fn();

    await expect(sender([send(1_000_000n)], onStage)).rejects.toBeInstanceOf(NotEnoughUsdcForGas);
    expect(onStage.mock.calls).toEqual([["pricing"]]);
  });

  it("prices a send without signing or sending it: its most in USDC, or nothing when sponsored", async () => {
    const quotes = { quotes: [{ paymaster: PAYMASTER, exchangeRate: toHex(3_000_000_000n), postOpGas: toHex(30_000n) }] };
    let mode = "erc20";
    bundlerStub.prepareCalls.length = 0;
    bundlerStub.failWhen = () => false;
    bundlerStub.request = async ({ method }: { method: string }) => (method === "ruma_getGasMode" ? { mode } : quotes);
    const client = {
      getCode: vi.fn(async () => "0x"),
      getTransactionCount: vi.fn(async () => 7),
      readContract: vi.fn(async () => 1_000_000n),
      estimateFeesPerGas: vi.fn(async () => ({ maxFeePerGas: 5_000_000n })),
    };
    const sender = createPimlicoSender({
      owner: { address: OWNER } as never,
      client: client as never,
      chain: base,
      gasToken: USDC_ADDRESS_BASE,
      rpcUrl: "http://localhost/api/aa/rpc",
      getToken: async () => null,
      signAuthorization: vi.fn(async ({ chainId, nonce }: { chainId: number; nonce: number }) => ({ chainId, nonce, r: "0x01" as Hex, s: "0x02" as Hex, yParity: 0 })),
      diamond: null,
    });

    // (50k + 130k call, with its headroom + 100k + 30k postOp) gas × the max fee × the rate. The stub can't sign or send.
    await expect(sender.price([send(1n)])).resolves.toBe(9_300n);
    // One prepare prices it; the exact-approval prepare is only for sending.
    expect(bundlerStub.prepareCalls).toHaveLength(1);

    mode = "sponsored";
    await expect(sender.price([send(1n)])).resolves.toBe(0n);
  });

  it("prices user operations at Pimlico's gas price, never the node's zero priority fee", async () => {
    // Arbitrum's eth_maxPriorityFeePerGas is 0, so viem's default fees made Pimlico refuse the send:
    // "maxPriorityFeePerGas must be at least 132000 (current maxPriorityFeePerGas: 0)".
    const asked: string[] = [];
    bundlerStub.request = async ({ method }: { method: string }) => {
      asked.push(method);
      return {
        slow: { maxFeePerGas: toHex(26_580_000n), maxPriorityFeePerGas: toHex(132_000n) },
        standard: { maxFeePerGas: toHex(27_908_496n), maxPriorityFeePerGas: toHex(138_600n) },
        fast: { maxFeePerGas: toHex(29_237_472n), maxPriorityFeePerGas: toHex(145_200n) },
      };
    };
    createPimlicoSender({
      owner: { address: OWNER } as never,
      client: {} as never,
      chain: base,
      gasToken: USDC_ADDRESS_BASE,
      rpcUrl: "http://localhost/api/aa/rpc",
      getToken: async () => null,
      signAuthorization: vi.fn(),
      diamond: null,
    });
    const estimate = (bundlerStub.config as { userOperation?: { estimateFeesPerGas?: () => Promise<unknown> } }).userOperation?.estimateFeesPerGas;
    expect(await estimate?.()).toEqual({ maxFeePerGas: 29_237_472n, maxPriorityFeePerGas: 145_200n });
    expect(asked).toEqual(["pimlico_getUserOperationGasPrice"]);

    bundlerStub.request = async () => ({ fast: { maxFeePerGas: "nope" } });
    await expect(estimate?.()).rejects.toThrow(/gas price/);
  });
});
