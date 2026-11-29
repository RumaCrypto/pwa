import { isAddress, isHex, type Address, type Hex } from "viem";
import { ALLOWED_AA_METHODS, SPONSORED_METHODS, delegationProblem, sponsorshipProblem, userOperationShapeProblem } from "./policy";

export type JsonRpcRequest = { jsonrpc: "2.0"; id: number | string; method: string; params?: unknown[] };

export interface AaProxyDeps {
  /** Contracts a sponsored call may target. */
  targets: Address[];
  /** Ruma's Pimlico sponsorship policy; always used, whatever the client sends. */
  policyId: string;
  /** Whether `address` is the caller's Privy embedded wallet. */
  ownsWallet(userId: string, address: string): Promise<boolean>;
  getCode(address: Address): Promise<Hex | undefined>;
  getNonce(address: Address): Promise<number>;
  /** Sends the request to Pimlico and returns its JSON-RPC response as it is. */
  forward(body: JsonRpcRequest): Promise<unknown>;
}

const PAYMASTER_METHODS = new Set(["pm_getPaymasterStubData", "pm_getPaymasterData"]);
/** ERC-7677: the paymaster context is the fourth param. */
const CONTEXT_PARAM = 3;

/**
 * Forwarding `eth_sendUserOperation` failed in a way that says nothing about
 * whether Pimlico took it (a 5xx, a reset, a timeout). Deliberately not a
 * code the client reads as "refused", so it never sends the transaction twice.
 */
export const OUTCOME_UNKNOWN_CODE = -32098;

const rpcError = (id: JsonRpcRequest["id"] | null, code: number, message: string) => ({ jsonrpc: "2.0" as const, id, error: { code, message } });
const refused = (id: JsonRpcRequest["id"], reason: string) => rpcError(id, -32001, `Sponsorship refused: ${reason}`);

function parseRequest(body: unknown): JsonRpcRequest | null {
  const b = body as Partial<JsonRpcRequest> | null;
  if (!b || typeof b !== "object" || b.jsonrpc !== "2.0" || typeof b.method !== "string") return null;
  if (typeof b.id !== "number" && typeof b.id !== "string") return null;
  if (b.params !== undefined && !Array.isArray(b.params)) return null;
  return b as JsonRpcRequest;
}

/**
 * Checks one bundler/paymaster request from the client and forwards it to
 * Pimlico. A request that carries a user operation is sponsored only when its
 * sender is one of the caller's wallets and every call it makes goes to an
 * allowed contract. Always answers with a JSON-RPC object; never throws.
 */
export async function handleAaRpc(body: unknown, userId: string, deps: AaProxyDeps): Promise<unknown> {
  const request = parseRequest(body);
  if (!request) return rpcError(null, -32600, "Invalid request");
  if (!ALLOWED_AA_METHODS.has(request.method)) return rpcError(request.id, -32601, "Method not allowed");

  let forwarded = request;
  if (SPONSORED_METHODS.has(request.method)) {
    const op = request.params?.[0] as { sender?: unknown; callData?: unknown } | undefined;
    if (!op || typeof op.sender !== "string" || !isAddress(op.sender) || typeof op.callData !== "string" || !isHex(op.callData)) {
      return rpcError(request.id, -32602, "Invalid user operation");
    }
    if (!(await deps.ownsWallet(userId, op.sender))) return refused(request.id, "not your wallet");
    // The calls only mean something if the sender runs the Simple7702 account.
    const shape = userOperationShapeProblem(op as Record<string, unknown>, request.params?.[1]);
    if (shape) return refused(request.id, shape);
    const problem = sponsorshipProblem(op.callData, deps.targets);
    if (problem) return refused(request.id, problem);
    const delegation = await delegationProblem(op as Record<string, unknown>, deps).catch(() => "Could not check the wallet");
    if (delegation) return refused(request.id, delegation);

    if (PAYMASTER_METHODS.has(request.method)) {
      const params = [...(request.params ?? [])];
      params[CONTEXT_PARAM] = { sponsorshipPolicyId: deps.policyId };
      forwarded = { ...request, params };
    }
  }

  try {
    return await deps.forward(forwarded);
  } catch (error) {
    console.error("[aa-proxy] forwarding to Pimlico failed:", error instanceof Error ? error.message : "unknown");
    if (request.method === "eth_sendUserOperation") return rpcError(request.id, OUTCOME_UNKNOWN_CODE, "Bundler outcome unknown");
    return rpcError(request.id, -32603, "Bundler unavailable");
  }
}
