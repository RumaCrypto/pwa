import { describe, expect, it, vi } from "vitest";
import { encodeFunctionData, parseAbi, type Address } from "viem";
import { handleAaRpc, type AaProxyDeps } from "./proxy-handler";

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
const userOp = (callData = execute(USDC)) => ({ sender: USER_WALLET, callData, nonce: "0x0" });

function deps(overrides: Partial<AaProxyDeps> = {}): AaProxyDeps {
  return {
    targets: [DIAMOND, USDC],
    policyId: "sp_real",
    ownsWallet: vi.fn(async () => true),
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
});
