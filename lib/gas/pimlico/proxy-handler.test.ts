import { describe, expect, it, vi } from "vitest";
import { encodeFunctionData, erc20Abi, numberToHex, parseAbi, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { createMemoryFreeOps, EXHAUSTED_FREE_OPS } from "./gas-mode";
import { DELEGATED_TO_SIMPLE_7702, PIMLICO_PAYMASTER, SIMPLE_7702_IMPLEMENTATION } from "./policy";
import { ownWalletGas } from "./own-wallet";
import { handleAaRpc, type AaProxyDeps, type OwnWalletAaProxyDeps } from "./proxy-handler";

const USER_WALLET = "0x65a1501669943F82A8FFf66AE419CBfF03934ba5" as Address;
const DIAMOND = "0x4cad6eC90e65baBec9335cAd728DDC610c316368" as Address;
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" as Address;
const WETH = "0x4200000000000000000000000000000000000006" as Address;
const ENTRY_POINT = "0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108";

const SIMPLE_7702 = parseAbi([
  "function execute(address target, uint256 value, bytes data)",
  "function executeBatch((address target, uint256 value, bytes data)[] calls)",
]);
const execute = (to: Address) => encodeFunctionData({ abi: SIMPLE_7702, functionName: "execute", args: [to, 0n, "0x"] });
const batch = (...targets: Address[]) =>
  encodeFunctionData({ abi: SIMPLE_7702, functionName: "executeBatch", args: [targets.map((target) => ({ target, value: 0n, data: "0x" as const }))] });
/** Encoded independently of policy.ts, from the signature, as a cross-check of its selector. */
const setUpiData = encodeFunctionData({
  abi: parseAbi(["function setSellOrderUpiWithFiat(uint256 _orderId, string _userEncUpi, uint256 _updatedFiatAmount)"]),
  functionName: "setSellOrderUpiWithFiat",
  args: [42n, "encrypted-upi", 0n],
});
const setUpi = encodeFunctionData({ abi: SIMPLE_7702, functionName: "execute", args: [DIAMOND, 0n, setUpiData] });
const setUpiWithApproval = encodeFunctionData({
  abi: SIMPLE_7702,
  functionName: "executeBatch",
  args: [[{ target: USDC, value: 0n, data: "0x" }, { target: DIAMOND, value: 0n, data: setUpiData }]],
});
const TREASURY = "0x7777777777777777777777777777777777777777" as Address;
const feeTo = (to: Address, amount: bigint) =>
  encodeFunctionData({ abi: parseAbi(["function transfer(address to, uint256 amount)"]), functionName: "transfer", args: [to, amount] });
const setUpiWithFee = (to: Address = TREASURY, amount = 500_000n) =>
  encodeFunctionData({
    abi: SIMPLE_7702,
    functionName: "executeBatch",
    args: [[{ target: USDC, value: 0n, data: feeTo(to, amount) }, { target: DIAMOND, value: 0n, data: setUpiData }]],
  });
const userOp = (callData = execute(USDC), nonce = "0x0") => ({ sender: USER_WALLET, callData, nonce });

function deps(overrides: Partial<AaProxyDeps> = {}): AaProxyDeps {
  return {
    targets: [DIAMOND, USDC],
    diamond: DIAMOND,
    treasury: TREASURY,
    policyId: "sp_real",
    freeOps: createMemoryFreeOps(),
    freeOpsLimit: 2,
    token: USDC,
    ownsWallet: vi.fn(async () => true),
    getCode: vi.fn(async () => DELEGATED_TO_SIMPLE_7702 as `0x${string}`),
    getNonce: vi.fn(async () => 7),
    forward: vi.fn(async (body) => ({ jsonrpc: "2.0", id: body.id, result: "ok" })),
    ...overrides,
  };
}

describe("handleAaRpc", () => {
  it("forwards a plain bundler call as it is", async () => {
    const d = deps();
    const body = { jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] };
    expect(await handleAaRpc(body, "u1", d)).toEqual({ jsonrpc: "2.0", id: 1, result: "ok" });
    expect(d.forward).toHaveBeenCalledWith(body);
  });

  it("refuses methods that would turn the proxy into a general RPC", async () => {
    const d = deps();
    expect(await handleAaRpc({ jsonrpc: "2.0", id: 2, method: "eth_sendRawTransaction", params: ["0x"] }, "u1", d)).toMatchObject({
      id: 2,
      error: { code: -32601 },
    });
    expect(d.forward).not.toHaveBeenCalled();
  });

  it("always sponsors with Ruma's policy, whatever the client sends", async () => {
    const d = deps();
    await handleAaRpc(
      { jsonrpc: "2.0", id: 3, method: "pm_getPaymasterData", params: [userOp(), ENTRY_POINT, "0x2105", { sponsorshipPolicyId: "sp_attacker" }] },
      "u1",
      d,
    );
    expect(d.forward).toHaveBeenCalledWith(expect.objectContaining({ params: [userOp(), ENTRY_POINT, "0x2105", { sponsorshipPolicyId: "sp_real" }] }));
  });

  it("refuses to sponsor a wallet that is not the caller's", async () => {
    const d = deps({ ownsWallet: vi.fn(async () => false) });
    expect(await handleAaRpc({ jsonrpc: "2.0", id: 4, method: "pm_getPaymasterStubData", params: [userOp(), ENTRY_POINT, "0x2105", {}] }, "u1", d)).toMatchObject({
      error: { code: -32001, message: "Sponsorship refused: not your wallet" },
    });
    expect(d.forward).not.toHaveBeenCalled();
  });

  it("refuses a batch that calls any contract outside the list", async () => {
    const d = deps();
    expect(await handleAaRpc({ jsonrpc: "2.0", id: 5, method: "eth_sendUserOperation", params: [userOp(batch(USDC, WETH)), ENTRY_POINT] }, "u1", d)).toMatchObject({
      error: { code: -32001, message: "Sponsorship refused: Contract not allowed" },
    });
    expect(d.forward).not.toHaveBeenCalled();
  });

  it("answers a malformed request with an invalid-request error", async () => {
    expect(await handleAaRpc(null, "u1", deps())).toMatchObject({ error: { code: -32600 } });
  });

  describe("who runs the sender's code", () => {
    // Anvil's first test key: never holds real funds.
    const signer = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
    const send = (op: Record<string, unknown>, d = deps()) =>
      handleAaRpc({ jsonrpc: "2.0", id: 9, method: "eth_sendUserOperation", params: [op, ENTRY_POINT] }, "u1", d);
    const delegation = async (nonce = 7, contractAddress: Address = SIMPLE_7702_IMPLEMENTATION) => {
      const a = await signer.signAuthorization({ contractAddress, chainId: 8453, nonce });
      return { address: contractAddress, chainId: numberToHex(8453), nonce: numberToHex(nonce), r: a.r, s: a.s, yParity: numberToHex(a.yParity ?? 0) };
    };

    it("refuses a sender whose code is not the Simple7702 account", async () => {
      const d = deps({ getCode: vi.fn(async () => "0xef01001234567890123456789012345678901234567890" as `0x${string}`) });
      expect(await send(userOp(), d)).toMatchObject({ error: { code: -32001, message: "Sponsorship refused: Wallet does not run the sponsored account" } });
      expect(d.forward).not.toHaveBeenCalled();
    });

    it("accepts a delegation the sender signed for its current nonce", async () => {
      const d = deps({ getCode: vi.fn(async () => undefined) });
      await send({ sender: signer.address, callData: execute(USDC), nonce: "0x0", eip7702Auth: await delegation() }, d);
      expect(d.forward).toHaveBeenCalled();
    });

    it("refuses a delegation someone else signed", async () => {
      const d = deps({ getCode: vi.fn(async () => undefined) });
      expect(await send({ sender: USER_WALLET, callData: execute(USDC), eip7702Auth: await delegation() }, d)).toMatchObject({
        error: { message: "Sponsorship refused: Delegation not signed by the sender" },
      });
    });

    it("refuses a delegation for a stale nonce", async () => {
      const d = deps({ getCode: vi.fn(async () => undefined) });
      expect(await send({ sender: signer.address, callData: execute(USDC), eip7702Auth: await delegation(6) }, d)).toMatchObject({
        error: { message: "Sponsorship refused: Stale delegation" },
      });
    });

    it("refuses a delegation to the attacker's own contract", async () => {
      const d = deps();
      expect(await send({ sender: signer.address, callData: execute(USDC), eip7702Auth: await delegation(7, WETH) }, d)).toMatchObject({
        error: { message: "Sponsorship refused: Delegation not allowed" },
      });
    });

    it("refuses an operation for another entry point", async () => {
      const d = deps();
      expect(
        await handleAaRpc({ jsonrpc: "2.0", id: 10, method: "eth_sendUserOperation", params: [userOp(), "0x0000000071727De22E5E9d8BAf0edAc6f37da032"] }, "u1", d),
      ).toMatchObject({ error: { message: "Sponsorship refused: Entry point not allowed" } });
    });

    it("never reports a failed send as a refusal, since the operation may have gone out", async () => {
      const d = deps({ forward: vi.fn(async () => Promise.reject(new Error("502 Bad Gateway"))) });
      expect(await send(userOp(), d)).toMatchObject({ error: { code: -32098, message: "Bundler outcome unknown" } });
    });
  });

  describe("gas mode", () => {
    const pm = (params: unknown[], method = "pm_getPaymasterData") => ({ jsonrpc: "2.0" as const, id: 20, method, params });
    const sentCtx = (d: AaProxyDeps) => (vi.mocked(d.forward).mock.calls.at(-1)![0].params as unknown[])[3];
    const sendWith = (paymasterData?: string, paymaster: Address = PIMLICO_PAYMASTER) => ({
      jsonrpc: "2.0" as const,
      id: 21,
      method: "eth_sendUserOperation",
      params: [paymasterData ? { ...userOp(), paymaster, paymasterData } : userOp(), ENTRY_POINT],
    });
    const sendOp = sendWith("0x00aa");
    const mode = (d: AaProxyDeps) => handleAaRpc({ jsonrpc: "2.0", id: 22, method: "ruma_getGasMode", params: [USER_WALLET] }, "u1", d);

    const dataFor = (nonce: string, d: AaProxyDeps) => handleAaRpc(pm([userOp(execute(USDC), nonce), ENTRY_POINT, "0x2105", {}]), "u1", d);
    const modeAt = (nonce: string, d: AaProxyDeps) => handleAaRpc({ jsonrpc: "2.0", id: 22, method: "ruma_getGasMode", params: [USER_WALLET, execute(USDC), nonce] }, "u1", d);

    it("answers ruma_getGasMode with sponsored, then erc20 once two nonces got sponsored data", async () => {
      const d = deps();
      expect(await mode(d)).toEqual({ jsonrpc: "2.0", id: 22, result: { mode: "sponsored" } });
      await dataFor("0x0", d);
      await dataFor("0x1", d);
      expect(await mode(d)).toEqual({ jsonrpc: "2.0", id: 22, result: { mode: "erc20" } });
      expect(await modeAt("0x2", d)).toMatchObject({ result: { mode: "erc20" } });
    });

    it("keeps a retry of an already counted nonce sponsored after the free operations are used", async () => {
      const d = deps();
      await dataFor("0x0", d);
      await dataFor("0x1", d);
      expect(await modeAt("0x1", d)).toMatchObject({ result: { mode: "sponsored" } });
      await dataFor("0x1", d);
      expect(sentCtx(d)).toEqual({ sponsorshipPolicyId: "sp_real" });
      expect(await handleAaRpc(sendOp, "u1", d)).toMatchObject({ result: "ok" });
    });

    it("refuses a malformed nonce", async () => {
      expect(await modeAt("7", deps())).toMatchObject({ error: { code: -32602, message: "Invalid nonce" } });
      expect(await dataFor("nope", deps())).toMatchObject({ error: { code: -32602, message: "Invalid nonce" } });
    });

    it("charges USDC from the first operation when no free operations are configured", async () => {
      const d = deps({ freeOpsLimit: 0 });
      expect(await mode(d)).toEqual({ jsonrpc: "2.0", id: 22, result: { mode: "erc20" } });
      const refusedSend = await handleAaRpc(sendOp, "u1", d);
      expect((refusedSend as { error?: { message?: string } }).error?.message).toMatch(/free operations used up/);
      expect(d.forward).not.toHaveBeenCalled();
    });

    it("sponsors as many operations as configured", async () => {
      const d = deps({ freeOpsLimit: 3 });
      for (const nonce of ["0x0", "0x1", "0x2"]) {
        await dataFor(nonce, d);
        expect(sentCtx(d)).toEqual({ sponsorshipPolicyId: "sp_real" });
      }
      await dataFor("0x3", d);
      expect(sentCtx(d)).toEqual({ token: USDC });
    });

    it("checks the wallet and the address for ruma_getGasMode", async () => {
      const d = deps({ ownsWallet: vi.fn(async () => false) });
      expect(await mode(d)).toMatchObject({ error: { code: -32001, message: "Sponsorship refused: not your wallet" } });
      expect(await handleAaRpc({ jsonrpc: "2.0", id: 1, method: "ruma_getGasMode", params: ["nope"] }, "u1", deps())).toMatchObject({ error: { code: -32602 } });
    });

    it("replaces whatever context the client sent with the one for the user's mode", async () => {
      const d = deps();
      await handleAaRpc(pm([userOp(), ENTRY_POINT, "0x2105", { token: WETH }]), "u1", d);
      expect(sentCtx(d)).toEqual({ sponsorshipPolicyId: "sp_real" });
      await d.freeOps.exhaust("u1");
      await handleAaRpc(pm([userOp(execute(USDC), "0x1"), ENTRY_POINT, "0x2105", { sponsorshipPolicyId: "sp_attacker", token: WETH }]), "u1", d);
      expect(sentCtx(d)).toEqual({ token: USDC });
    });

    it("counts a nonce once, however many attempts fetched data for it", async () => {
      const d = deps();
      for (let i = 0; i < 30; i++) await dataFor("0x0", d);
      expect(await d.freeOps.used("u1")).toBe(1);
      expect(await handleAaRpc(sendOp, "u1", d)).toMatchObject({ result: "ok" });
      expect(await d.freeOps.used("u1")).toBe(1);
    });

    it("does not count stub data", async () => {
      const d = deps();
      await handleAaRpc(pm([userOp(), ENTRY_POINT, "0x2105", {}], "pm_getPaymasterStubData"), "u1", d);
      expect(await d.freeOps.used("u1")).toBe(0);
    });

    it("counts the nonce before forwarding the data request", async () => {
      const d = deps();
      let seen: number | undefined;
      vi.mocked(d.forward).mockImplementation(async (b) => {
        seen = await d.freeOps.used("u1");
        return { jsonrpc: "2.0", id: b.id, result: "ok" };
      });
      await dataFor("0x0", d);
      expect(seen).toBe(1);
    });

    it("lets only one of two concurrent new nonces take the last free operation", async () => {
      const d = deps();
      await d.freeOps.claim("u1", "5");
      const answers = await Promise.all([dataFor("0x6", d), dataFor("0x7", d)]);
      expect(answers.filter((a) => (a as { error?: { message?: string } }).error?.message === "Sponsorship refused: free operations used up")).toHaveLength(1);
      expect(d.forward).toHaveBeenCalledTimes(1);
      expect(await d.freeOps.used("u1")).toBe(2);
    });

    it("refuses a sponsored send whose nonce never got sponsored data, prefetched or after the free operations are used", async () => {
      const fresh = deps();
      const usedUp = deps();
      await usedUp.freeOps.exhaust("u1");
      for (const d of [fresh, usedUp]) {
        expect(await handleAaRpc(sendOp, "u1", d)).toMatchObject({ error: { code: -32001, message: "Sponsorship refused: free operations used up" } });
        expect(d.forward).not.toHaveBeenCalled();
      }
    });

    it("forwards without counting a send that pays in USDC or has no paymaster", async () => {
      const d = deps();
      await handleAaRpc(sendWith("0x02aa"), "u1", d);
      await handleAaRpc(sendWith(), "u1", d);
      expect(d.forward).toHaveBeenCalledTimes(2);
      expect(await d.freeOps.used("u1")).toBe(0);
    });

    it("refuses a send through an unknown paymaster", async () => {
      const d = deps();
      expect(await handleAaRpc(sendWith("0x00aa", WETH), "u1", d)).toMatchObject({ error: { code: -32001, message: "Sponsorship refused: unsupported paymaster" } });
      expect(await handleAaRpc(sendWith("0x08aa"), "u1", d)).toMatchObject({ error: { code: -32001, message: "Sponsorship refused: unsupported paymaster" } });
      expect(d.forward).not.toHaveBeenCalled();
    });

    it("exhausts the free allowance when Pimlico refuses a sponsored request", async () => {
      const d = deps({ forward: vi.fn(async (b) => ({ jsonrpc: "2.0", id: b.id, error: { code: -32000, message: "policy" } })) });
      await handleAaRpc(pm([userOp(), ENTRY_POINT, "0x2105", {}]), "u1", d);
      expect(await d.freeOps.used("u1")).toBe(EXHAUSTED_FREE_OPS);
    });

    it.each([-32005, -32500, -32507, -32521, -32602, -32603])("neither counts nor exhausts when Pimlico answers a transient or invalid error (%d)", async (code) => {
      const d = deps({ forward: vi.fn(async (b) => ({ jsonrpc: "2.0", id: b.id, error: { code, message: "transient" } })) });
      await handleAaRpc(pm([userOp(), ENTRY_POINT, "0x2105", {}]), "u1", d);
      expect(await d.freeOps.used("u1")).toBe(0);
    });

    it("neither counts nor exhausts when the forward throws", async () => {
      const d = deps({ forward: vi.fn(async () => Promise.reject(new Error("timeout"))) });
      await handleAaRpc(pm([userOp(), ENTRY_POINT, "0x2105", {}]), "u1", d);
      expect(await d.freeOps.used("u1")).toBe(0);
    });

    describe("payout details (setSellOrderUpiWithFiat)", () => {
      const payout = (callData = setUpi) => ({ ...userOp(callData), paymaster: PIMLICO_PAYMASTER, paymasterData: "0x00aa" });
      const modeFor = (d: AaProxyDeps, callData: string) =>
        handleAaRpc({ jsonrpc: "2.0", id: 23, method: "ruma_getGasMode", params: [USER_WALLET, callData] }, "u1", d);

      it("sponsors a setUpi-only operation after the free operations are used, and never counts it", async () => {
        const d = deps();
        await d.freeOps.exhaust("u1");
        await handleAaRpc(pm([userOp(setUpi), ENTRY_POINT, "0x2105", {}]), "u1", d);
        expect(sentCtx(d)).toEqual({ sponsorshipPolicyId: "sp_real" });
        expect(await handleAaRpc({ jsonrpc: "2.0", id: 24, method: "eth_sendUserOperation", params: [payout(), ENTRY_POINT] }, "u1", d)).toMatchObject({ result: "ok" });
        const fresh = deps();
        await handleAaRpc({ jsonrpc: "2.0", id: 24, method: "eth_sendUserOperation", params: [payout(), ENTRY_POINT] }, "u1", fresh);
        expect(await fresh.freeOps.used("u1")).toBe(0);
      });

      it("never exhausts the free operations on a refused setUpi request", async () => {
        const d = deps({ forward: vi.fn(async (b) => ({ jsonrpc: "2.0", id: b.id, error: { code: -32000, message: "policy" } })) });
        await handleAaRpc(pm([userOp(setUpi), ENTRY_POINT, "0x2105", {}]), "u1", d);
        expect(await d.freeOps.used("u1")).toBe(0);
      });

      it("does not exempt a batch of setUpi plus another call", async () => {
        const d = deps();
        await d.freeOps.exhaust("u1");
        await handleAaRpc(pm([userOp(setUpiWithApproval), ENTRY_POINT, "0x2105", {}]), "u1", d);
        expect(sentCtx(d)).toEqual({ token: USDC });
        expect(await handleAaRpc({ jsonrpc: "2.0", id: 24, method: "eth_sendUserOperation", params: [payout(setUpiWithApproval), ENTRY_POINT] }, "u1", d)).toMatchObject({
          error: { code: -32001, message: "Sponsorship refused: free operations used up" },
        });
      });

      it("sponsors Ruma's fee batched with setUpi, and never counts it", async () => {
        const d = deps();
        await d.freeOps.exhaust("u1");
        expect(await modeFor(d, setUpiWithFee())).toMatchObject({ result: { mode: "sponsored" } });
        await handleAaRpc(pm([userOp(setUpiWithFee()), ENTRY_POINT, "0x2105", {}]), "u1", d);
        expect(sentCtx(d)).toEqual({ sponsorshipPolicyId: "sp_real" });
        expect(await handleAaRpc({ jsonrpc: "2.0", id: 24, method: "eth_sendUserOperation", params: [payout(setUpiWithFee()), ENTRY_POINT] }, "u1", d)).toMatchObject({ result: "ok" });
      });

      it("does not exempt a fee sent anywhere but the treasury", async () => {
        const d = deps();
        await d.freeOps.exhaust("u1");
        expect(await modeFor(d, setUpiWithFee(USER_WALLET))).toMatchObject({ result: { mode: "erc20" } });
        expect(await modeFor(d, setUpiWithFee(TREASURY, 0n))).toMatchObject({ result: { mode: "erc20" } });
        expect(await modeFor(d, setUpiWithFee(TREASURY))).toMatchObject({ result: { mode: "sponsored" } });
        const noTreasury = deps({ treasury: null });
        await noTreasury.freeOps.exhaust("u1");
        expect(await modeFor(noTreasury, setUpiWithFee())).toMatchObject({ result: { mode: "erc20" } });
      });

      it("sponsors Ruma's fee sent on its own once an order completes, and never counts it", async () => {
        const fee = (to: Address, amount: bigint) => encodeFunctionData({ abi: SIMPLE_7702, functionName: "execute", args: [USDC, 0n, feeTo(to, amount)] });
        const d = deps();
        await d.freeOps.exhaust("u1");
        expect(await modeFor(d, fee(TREASURY, 10_000n))).toMatchObject({ result: { mode: "sponsored" } });
        await handleAaRpc(pm([userOp(fee(TREASURY, 10_000n)), ENTRY_POINT, "0x2105", {}]), "u1", d);
        expect(sentCtx(d)).toEqual({ sponsorshipPolicyId: "sp_real" });
        const fresh = deps();
        expect(await handleAaRpc({ jsonrpc: "2.0", id: 24, method: "eth_sendUserOperation", params: [payout(fee(TREASURY, 10_000n)), ENTRY_POINT] }, "u1", fresh)).toMatchObject({ result: "ok" });
        expect(await fresh.freeOps.used("u1")).toBe(0);
        // Dust to the treasury would let anyone spend Ruma's gas; elsewhere it is no fee.
        expect(await modeFor(d, fee(TREASURY, 9_999n))).toMatchObject({ result: { mode: "erc20" } });
        expect(await modeFor(d, fee(USER_WALLET, 10_000n))).toMatchObject({ result: { mode: "erc20" } });
      });

      it("does not exempt setUpi sent to another contract", async () => {
        const d = deps();
        await d.freeOps.exhaust("u1");
        const elsewhere = encodeFunctionData({ abi: SIMPLE_7702, functionName: "execute", args: [USDC, 0n, setUpiData] });
        await handleAaRpc(pm([userOp(elsewhere), ENTRY_POINT, "0x2105", {}]), "u1", d);
        expect(sentCtx(d)).toEqual({ token: USDC });
      });

      it("answers sponsored through ruma_getGasMode for a setUpi operation, erc20 for others", async () => {
        const d = deps();
        await d.freeOps.exhaust("u1");
        expect(await modeFor(d, setUpi)).toEqual({ jsonrpc: "2.0", id: 23, result: { mode: "sponsored" } });
        expect(await modeFor(d, setUpiWithApproval)).toEqual({ jsonrpc: "2.0", id: 23, result: { mode: "erc20" } });
        expect(await modeFor(d, "nope")).toMatchObject({ error: { code: -32602 } });
      });
    });

    describe("pimlico_getTokenQuotes", () => {
      const quote = (tokens: Address[], entryPoint: unknown = ENTRY_POINT) => ({
        jsonrpc: "2.0" as const,
        id: 30,
        method: "pimlico_getTokenQuotes",
        params: [{ tokens }, entryPoint, "0x2105"],
      });

      it("forwards a quote for USDC as it is", async () => {
        const d = deps();
        const body = quote([USDC.toLowerCase() as Address]);
        await handleAaRpc(body, "u1", d);
        expect(d.forward).toHaveBeenCalledWith(body);
      });

      it("rejects a token quote for any token but USDC", async () => {
        const d = deps();
        expect(await handleAaRpc(quote([WETH]), "u1", d)).toMatchObject({ error: { code: -32602 } });
        expect(await handleAaRpc(quote([USDC, WETH]), "u1", d)).toMatchObject({ error: { code: -32602 } });
        expect(await handleAaRpc(quote([USDC], "0x0000000071727De22E5E9d8BAf0edAc6f37da032"), "u1", d)).toMatchObject({ error: { code: -32602 } });
        expect(d.forward).not.toHaveBeenCalled();
      });
    });
  });
});


describe("handleAaRpc on Arbitrum and Optimism", () => {
  const ARB_USDC = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831" as Address;
  const OP_USDT0 = "0x01bFF41798a0BcF287b996046Ca68b395DbC1071" as Address;
  const OP_USDT = "0x94b008aA00579c1307B0EF2c499aD98a8ce58e58" as Address;
  const RECIPIENT = "0x2222222222222222222222222222222222222222" as Address;
  const transferData = encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [RECIPIENT, 1_000_000n] });
  const approveData = encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [PIMLICO_PAYMASTER, 5_000n] });
  const transferOf = (token: Address) => encodeFunctionData({ abi: SIMPLE_7702, functionName: "execute", args: [token, 0n, transferData] });
  const paidTransferOf = (token: Address) =>
    encodeFunctionData({
      abi: SIMPLE_7702,
      functionName: "executeBatch",
      args: [[{ target: token, value: 0n, data: approveData }, { target: token, value: 0n, data: transferData }]],
    });

  function ownDeps(network: "eth" | "arb" | "op", overrides: Partial<OwnWalletAaProxyDeps> = {}) {
    // A store the own-wallet path must never touch.
    const freeOps = createMemoryFreeOps();
    const d: OwnWalletAaProxyDeps = {
      ownWallet: ownWalletGas(network),
      policyId: "sp_own",
      balanceOf: vi.fn(async () => 1_000_000n),
      sponsoredToday: vi.fn(async () => true),
      ownsWallet: vi.fn(async () => true),
      getCode: vi.fn(async () => DELEGATED_TO_SIMPLE_7702 as `0x${string}`),
      getNonce: vi.fn(async () => 7),
      forward: vi.fn(async (body) => ({ jsonrpc: "2.0", id: body.id, result: "ok" })),
      ...overrides,
    };
    return { d: { ...d, freeOps }, freeOps };
  }
  const modeFor = (d: OwnWalletAaProxyDeps, callData?: string) =>
    handleAaRpc({ jsonrpc: "2.0", id: 40, method: "ruma_getGasMode", params: callData ? [USER_WALLET, callData] : [USER_WALLET] }, "u1", d);
  const pm = (callData: string, context: unknown = {}, method = "pm_getPaymasterData", gas: Record<string, string> = GAS) => ({
    jsonrpc: "2.0" as const,
    id: 41,
    method,
    params: [{ ...userOp(callData as `0x${string}`), ...gas }, ENTRY_POINT, "0xa4b1", context],
  });
  const transferAmount = (token: Address, amount: bigint) =>
    encodeFunctionData({
      abi: SIMPLE_7702,
      functionName: "execute",
      args: [token, 0n, encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [RECIPIENT, amount] })],
    });
  // Optimism-like gas: 0.001 gwei, ~400k gas in all.
  const GAS = { callGasLimit: "0x186a0", verificationGasLimit: "0x186a0", preVerificationGas: "0x186a0", maxFeePerGas: "0xf4240", maxPriorityFeePerGas: "0xf4240" };
  const send = (callData: string, paymasterData = "0x02aa", gas: Record<string, string> = GAS) => ({
    jsonrpc: "2.0" as const,
    id: 42,
    method: "eth_sendUserOperation",
    params: [{ ...userOp(callData as `0x${string}`), ...gas, paymaster: PIMLICO_PAYMASTER, paymasterData }, ENTRY_POINT],
  });
  const sentCtx = (d: OwnWalletAaProxyDeps) => (vi.mocked(d.forward).mock.calls.at(-1)![0].params as unknown[])[3];

  it("forwards Pimlico's gas price, which the sender now prices operations with", async () => {
    const { d } = ownDeps("arb");
    const ask = { jsonrpc: "2.0" as const, id: 46, method: "pimlico_getUserOperationGasPrice", params: [] };
    expect(await handleAaRpc(ask, "u1", d)).toEqual({ jsonrpc: "2.0", id: 46, result: "ok" });
    expect(d.forward).toHaveBeenCalledWith(ask);
    const onBase = deps();
    expect(await handleAaRpc(ask, "u1", onBase)).toEqual({ jsonrpc: "2.0", id: 46, result: "ok" });
  });

  it("answers erc20 for a gas token's transfer though no free operation was used", async () => {
    const { d, freeOps } = ownDeps("arb");
    expect(await modeFor(d, transferOf(ARB_USDC))).toEqual({ jsonrpc: "2.0", id: 40, result: { mode: "erc20" } });
    expect(await modeFor(d)).toEqual({ jsonrpc: "2.0", id: 40, result: { mode: "erc20" } });
    expect(await freeOps.used("u1")).toBe(0);
  });

  it("forwards a USDC transfer paid in USDC, with the token in the paymaster context", async () => {
    const { d } = ownDeps("arb");
    expect(await handleAaRpc(pm(paidTransferOf(ARB_USDC)), "u1", d)).toMatchObject({ result: "ok" });
    expect(sentCtx(d)).toEqual({ token: ARB_USDC });
    expect(await handleAaRpc(send(paidTransferOf(ARB_USDC)), "u1", d)).toMatchObject({ result: "ok" });
  });

  it("refuses a transfer of Base's USDC", async () => {
    const { d } = ownDeps("arb");
    expect(await handleAaRpc(pm(transferOf(USDC)), "u1", d)).toMatchObject({ error: { code: -32001 } });
    expect(await handleAaRpc(send(transferOf(USDC)), "u1", d)).toMatchObject({ error: { code: -32001 } });
    expect(d.forward).not.toHaveBeenCalled();
  });

  it("refuses a call to the diamond", async () => {
    const { d } = ownDeps("arb");
    expect(await handleAaRpc(pm(setUpi), "u1", d)).toMatchObject({ error: { code: -32001 } });
    expect(await modeFor(d, setUpi)).toEqual({ jsonrpc: "2.0", id: 40, result: { mode: "erc20" } });
    expect(d.forward).not.toHaveBeenCalled();
  });

  it("refuses a paymaster context naming another token", async () => {
    const { d } = ownDeps("arb");
    expect(await handleAaRpc(pm(paidTransferOf(ARB_USDC), { token: USDC }), "u1", d)).toMatchObject({ error: { code: -32001 } });
    expect(d.forward).not.toHaveBeenCalled();
  });

  it("quotes only that network's gas tokens", async () => {
    const { d } = ownDeps("arb");
    const quote = (token: Address) => ({ jsonrpc: "2.0" as const, id: 43, method: "pimlico_getTokenQuotes", params: [{ tokens: [token] }, ENTRY_POINT, "0xa4b1"] });
    expect(await handleAaRpc(quote(ARB_USDC), "u1", d)).toMatchObject({ result: "ok" });
    expect(await handleAaRpc(quote(USDC), "u1", d)).toMatchObject({ error: { code: -32602 } });
    expect(await handleAaRpc(quote(OP_USDT0), "u1", d)).toMatchObject({ error: { code: -32602 } });
  });

  it("sponsors a single transfer of Optimism's USDT0, which Pimlico cannot charge in, without counting it", async () => {
    const { d, freeOps } = ownDeps("op");
    expect(await modeFor(d, transferOf(OP_USDT0))).toEqual({ jsonrpc: "2.0", id: 40, result: { mode: "sponsored" } });
    await handleAaRpc(pm(transferOf(OP_USDT0)), "u1", d);
    expect(sentCtx(d)).toEqual({ sponsorshipPolicyId: "sp_own" });
    expect(await handleAaRpc(send(transferOf(OP_USDT0), "0x00aa"), "u1", d)).toMatchObject({ result: "ok" });
    expect(await freeOps.used("u1")).toBe(0);
  });

  it("never sponsors a gas token's transfer", async () => {
    const { d } = ownDeps("arb");
    expect(await handleAaRpc(send(paidTransferOf(ARB_USDC), "0x00aa"), "u1", d)).toMatchObject({ error: { code: -32001 } });
    expect(d.forward).not.toHaveBeenCalled();
  });

  it("refuses a delegation signed for Base", async () => {
    const { d } = ownDeps("arb");
    const auth = { address: SIMPLE_7702_IMPLEMENTATION, chainId: "0x2105", nonce: "0x7", r: "0x1", s: "0x1", yParity: "0x0" };
    const body = { jsonrpc: "2.0" as const, id: 44, method: "pm_getPaymasterStubData", params: [{ ...userOp(paidTransferOf(ARB_USDC)), eip7702Auth: auth }, ENTRY_POINT, "0xa4b1", {}] };
    expect(await handleAaRpc(body, "u1", d)).toMatchObject({ error: { code: -32001, message: "Sponsorship refused: Delegation not allowed" } });
  });

  it("refuses to sponsor a zero-amount transfer", async () => {
    const { d } = ownDeps("op");
    const zero = transferAmount(OP_USDT0, 0n);
    expect(await modeFor(d, zero)).toEqual({ jsonrpc: "2.0", id: 40, result: { mode: "erc20" } });
    expect(await handleAaRpc(pm(zero), "u1", d)).toMatchObject({ error: { code: -32001 } });
    expect(await handleAaRpc(send(zero, "0x00aa"), "u1", d)).toMatchObject({ error: { code: -32001 } });
    expect(d.forward).not.toHaveBeenCalled();
  });

  it.each([
    ["above", 999_999n],
    ["below", 2_000_000n],
  ])("refuses to sponsor a transfer %s the sender's whole balance", async (_, balance) => {
    const { d } = ownDeps("op", { balanceOf: vi.fn(async () => balance) });
    expect(await handleAaRpc(pm(transferOf(OP_USDT0)), "u1", d)).toMatchObject({ error: { code: -32001, message: "Sponsorship refused: must send the whole balance" } });
    expect(await handleAaRpc(send(transferOf(OP_USDT0), "0x00aa"), "u1", d)).toMatchObject({ error: { code: -32001 } });
    expect(d.balanceOf).toHaveBeenCalledWith(OP_USDT0, USER_WALLET);
    expect(d.forward).not.toHaveBeenCalled();
  });

  it.each([
    [
      "to the sender itself",
      encodeFunctionData({
        abi: SIMPLE_7702,
        functionName: "execute",
        args: [OP_USDT0, 0n, encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [USER_WALLET, 1_000_000n] })],
      }),
      1_000_000n,
      "transfer to itself",
    ],
    ["under the $1 minimum, even of the whole balance", transferAmount(OP_USDT0, 999_999n), 999_999n, "amount below the minimum"],
  ])("refuses to sponsor a transfer %s", async (_, callData, balance, reason) => {
    const { d } = ownDeps("op", { balanceOf: vi.fn(async () => balance) });
    expect(await handleAaRpc(pm(callData), "u1", d)).toMatchObject({ error: { code: -32001, message: `Sponsorship refused: ${reason}` } });
    expect(await handleAaRpc(send(callData, "0x00aa"), "u1", d)).toMatchObject({ error: { code: -32001 } });
    expect(d.forward).not.toHaveBeenCalled();
  });

  it("counts sponsored paymaster data against the daily cap, and refuses once it is reached", async () => {
    const { d } = ownDeps("op", { sponsoredToday: vi.fn(async () => false) });
    expect(await handleAaRpc(pm(transferOf(OP_USDT0)), "u1", d)).toMatchObject({ error: { code: -32001, message: "Sponsorship refused: daily limit reached" } });
    expect(d.sponsoredToday).toHaveBeenCalledWith("u1");
    // The stub signs nothing, and paid operations never count.
    expect(await handleAaRpc(pm(transferOf(OP_USDT0), {}, "pm_getPaymasterStubData"), "u1", d)).toMatchObject({ result: "ok" });
    expect(await handleAaRpc(pm(paidTransferOf(OP_USDT)), "u1", d)).toMatchObject({ result: "ok" });
    expect(d.sponsoredToday).toHaveBeenCalledTimes(1);
  });

  it("refuses sponsored paymaster data when the daily cap cannot be checked", async () => {
    const { d } = ownDeps("op", { sponsoredToday: vi.fn(async () => Promise.reject(new Error("redis down"))) });
    expect(await handleAaRpc(pm(transferOf(OP_USDT0)), "u1", d)).toMatchObject({ error: { code: -32001, message: "Sponsorship refused: could not check the daily limit" } });
    expect(d.forward).not.toHaveBeenCalled();
  });

  it("tells the app which tokens it sponsors, none without a policy, and never on Base", async () => {
    const ask = { jsonrpc: "2.0" as const, id: 45, method: "ruma_getSponsoredTokens" };
    expect(await handleAaRpc(ask, "u1", ownDeps("op").d)).toEqual({ jsonrpc: "2.0", id: 45, result: { tokens: [OP_USDT0] } });
    expect(await handleAaRpc(ask, "u1", ownDeps("arb").d)).toEqual({ jsonrpc: "2.0", id: 45, result: { tokens: [] } });
    expect(await handleAaRpc(ask, "u1", ownDeps("op", { policyId: null }).d)).toEqual({ jsonrpc: "2.0", id: 45, result: { tokens: [] } });
    const base = deps();
    expect(await handleAaRpc(ask, "u1", base)).toMatchObject({ error: { code: -32601 } });
    expect(base.forward).not.toHaveBeenCalled();
  });

  it("refuses to sponsor an operation that could cost more than the cap", async () => {
    const { d } = ownDeps("op");
    // ~0.0003 ETH: 300k gas × 1 gwei.
    const dear = { ...GAS, maxFeePerGas: "0x3b9aca00" };
    expect(await handleAaRpc(pm(transferOf(OP_USDT0), {}, "pm_getPaymasterData", dear), "u1", d)).toMatchObject({
      error: { code: -32001, message: "Sponsorship refused: cost too high" },
    });
    expect(await handleAaRpc(send(transferOf(OP_USDT0), "0x00aa", dear), "u1", d)).toMatchObject({ error: { code: -32001 } });
    expect(d.forward).not.toHaveBeenCalled();
  });

  it("needs gas limits and fees before signing sponsored paymaster data", async () => {
    const { d } = ownDeps("op");
    expect(await handleAaRpc(pm(transferOf(OP_USDT0), {}, "pm_getPaymasterData", {}), "u1", d)).toMatchObject({ error: { code: -32001 } });
    // The stub comes before the estimate, so it has none yet.
    expect(await handleAaRpc(pm(transferOf(OP_USDT0), {}, "pm_getPaymasterStubData", {}), "u1", d)).toMatchObject({ result: "ok" });
  });

  it("sponsors nothing off Base without an own-wallet policy", async () => {
    const { d } = ownDeps("op", { policyId: null });
    expect(await modeFor(d, transferOf(OP_USDT0))).toEqual({ jsonrpc: "2.0", id: 40, result: { mode: "erc20" } });
    expect(await handleAaRpc(pm(transferOf(OP_USDT0)), "u1", d)).toMatchObject({ error: { code: -32001 } });
    expect(await handleAaRpc(send(transferOf(OP_USDT0), "0x00aa"), "u1", d)).toMatchObject({ error: { code: -32001 } });
    expect(d.forward).not.toHaveBeenCalled();
    // Paid operations still go through.
    expect(await handleAaRpc(pm(paidTransferOf(OP_USDT)), "u1", d)).toMatchObject({ result: "ok" });
  });

  it("on Ethereum sponsors nothing, even with a policy, and takes mainnet fees", async () => {
    const ETH_USDT = "0xdAC17F958D2ee523a2206206994597C13D831ec7" as Address;
    const { d } = ownDeps("eth");
    const ask = { jsonrpc: "2.0" as const, id: 45, method: "ruma_getSponsoredTokens" };
    expect(await handleAaRpc(ask, "u1", d)).toEqual({ jsonrpc: "2.0", id: 45, result: { tokens: [] } });
    expect(await modeFor(d, transferOf(ETH_USDT))).toEqual({ jsonrpc: "2.0", id: 40, result: { mode: "erc20" } });
    // 5 gwei: over Base's 1 gwei ceiling.
    const mainnet = { ...GAS, maxFeePerGas: "0x12a05f200", maxPriorityFeePerGas: "0x3b9aca00" };
    const reset = encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [PIMLICO_PAYMASTER, 0n] });
    const resetPaid = encodeFunctionData({
      abi: SIMPLE_7702,
      functionName: "executeBatch",
      args: [[{ target: ETH_USDT, value: 0n, data: reset }, { target: ETH_USDT, value: 0n, data: approveData }, { target: ETH_USDT, value: 0n, data: transferData }]],
    });
    expect(await handleAaRpc(pm(resetPaid, {}, "pm_getPaymasterData", mainnet), "u1", d)).toMatchObject({ result: "ok" });
    expect(sentCtx(d)).toEqual({ token: ETH_USDT });
    expect(await handleAaRpc(send(resetPaid, "0x02aa", mainnet), "u1", d)).toMatchObject({ result: "ok" });
    // A sponsored-mode send is refused.
    expect(await handleAaRpc(send(transferOf(ETH_USDT), "0x00aa", mainnet), "u1", d)).toMatchObject({ error: { code: -32001 } });
    // Arbitrum keeps the 1 gwei ceiling.
    expect(await handleAaRpc(send(paidTransferOf(ARB_USDC), "0x02aa", mainnet), "u1", ownDeps("arb").d)).toMatchObject({ error: { message: "Sponsorship refused: Fees too high" } });
  });

  it("accepts an erc20 operation with a large L1-data preVerificationGas, but not a sponsored one", async () => {
    const { d } = ownDeps("op");
    const l1Heavy = { ...GAS, preVerificationGas: "0x4c4b40" }; // 5M
    expect(await handleAaRpc(send(paidTransferOf(OP_USDT), "0x02aa", l1Heavy), "u1", d)).toMatchObject({ result: "ok" });
    expect(await handleAaRpc(send(transferOf(OP_USDT0), "0x00aa", l1Heavy), "u1", d)).toMatchObject({ error: { code: -32001, message: "Sponsorship refused: Gas limits too high" } });
  });
});
