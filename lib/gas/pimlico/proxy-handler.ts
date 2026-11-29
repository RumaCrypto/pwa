import { isAddress, isHex, type Address, type Hex } from "viem";
import { gasModeFor, type FreeOpsStore } from "./gas-mode";
import { ALLOWED_AA_METHODS, ENTRY_POINT_08, SPONSORED_METHODS, isPayoutDetailsOnly, paymasterModeOf, delegationProblem, sponsorshipProblem, userOperationShapeProblem } from "./policy";

export type JsonRpcRequest = { jsonrpc: "2.0"; id: number | string; method: string; params?: unknown[] };

export interface AaProxyDeps {
  /** Contracts a sponsored call may target. */
  targets: Address[];
  /** p2p.me's diamond: its payout-details call is always sponsored (see isPayoutDetailsOnly). */
  diamond: Address | null;
  /** Ruma's Pimlico sponsorship policy; used for a user's free operations, whatever the client sends. */
  policyId: string;
  /** How many sponsored operations each user has had. */
  freeOps: FreeOpsStore;
  /** The ERC-20 (USDC) a user pays gas in once the free operations are used. */
  token: Address;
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
 * Updates the user's free-operation count from Pimlico's answer. Only a sent
 * operation uses one up; a refused sponsored paymaster request means this user
 * cannot be sponsored, so the rest go to USDC. -32603 is Pimlico failing, not
 * refusing, and -32602 is a malformed request, so neither changes anything. Never throws: the answer must still reach the client.
 */
async function settleSponsored(method: string, answer: unknown, userId: string, freeOps: FreeOpsStore, sendIsSponsored: boolean) {
  const response = answer as { result?: unknown; error?: { code?: unknown } } | null;
  try {
    if (method === "eth_sendUserOperation") {
      if (sendIsSponsored && response && typeof response === "object" && "result" in response && response.result !== undefined) await freeOps.record(userId);
    } else if (PAYMASTER_METHODS.has(method) && response?.error && typeof response.error === "object" && response.error.code !== -32603 && response.error.code !== -32602) {
      await freeOps.exhaust(userId);
    }
  } catch (error) {
    console.error("[aa-proxy] updating free operations failed:", error instanceof Error ? error.message : "unknown");
  }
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

  if (request.method === "ruma_getGasMode") {
    const sender = request.params?.[0];
    if (typeof sender !== "string" || !isAddress(sender)) return rpcError(request.id, -32602, "Invalid address");
    // Optional: the operation's callData, so an always-sponsored operation can say so.
    const callData = request.params?.[1];
    if (callData !== undefined && (typeof callData !== "string" || !isHex(callData))) return rpcError(request.id, -32602, "Invalid call data");
    if (!(await deps.ownsWallet(userId, sender))) return refused(request.id, "not your wallet");
    const mode = callData !== undefined && isPayoutDetailsOnly(callData, deps.diamond) ? "sponsored" : gasModeFor(await deps.freeOps.used(userId));
    return { jsonrpc: "2.0" as const, id: request.id, result: { mode } };
  }

  if (request.method === "pimlico_getTokenQuotes") {
    const tokens = (request.params?.[0] as { tokens?: unknown } | undefined)?.tokens;
    const entryPoint = request.params?.[1];
    const onlyUsdc = Array.isArray(tokens) && tokens.length === 1 && typeof tokens[0] === "string" && tokens[0].toLowerCase() === deps.token.toLowerCase();
    if (!onlyUsdc || typeof entryPoint !== "string" || entryPoint.toLowerCase() !== ENTRY_POINT_08.toLowerCase()) {
      return rpcError(request.id, -32602, "Invalid token quote request");
    }
  }

  let forwarded = request;
  let sponsored = false;
  let sendIsSponsored = false;
  let exempt = false;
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

    // Decided here, never by the client: free operations are sponsored, later ones paid in USDC.
    // Payout details are always sponsored and never count as a free operation.
    exempt = isPayoutDetailsOnly(op.callData, deps.diamond);
    sponsored = exempt || gasModeFor(await deps.freeOps.used(userId)) === "sponsored";
    if (request.method === "eth_sendUserOperation") {
      // Paymaster data fetched while free could otherwise be sent after the allowance is gone.
      const paid = paymasterModeOf(op as Record<string, unknown>);
      if (paid === "unknown") return refused(request.id, "unsupported paymaster");
      if (paid === "sponsored" && !sponsored) return refused(request.id, "free operations used up");
      sendIsSponsored = paid === "sponsored";
    }
    if (PAYMASTER_METHODS.has(request.method)) {
      const params = [...(request.params ?? [])];
      params[CONTEXT_PARAM] = sponsored ? { sponsorshipPolicyId: deps.policyId } : { token: deps.token };
      forwarded = { ...request, params };
    }
  }

  try {
    const answer = await deps.forward(forwarded);
    if (sponsored && !exempt) await settleSponsored(request.method, answer, userId, deps.freeOps, sendIsSponsored);
    return answer;
  } catch (error) {
    console.error("[aa-proxy] forwarding to Pimlico failed:", error instanceof Error ? error.message : "unknown");
    if (request.method === "eth_sendUserOperation") return rpcError(request.id, OUTCOME_UNKNOWN_CODE, "Bundler outcome unknown");
    return rpcError(request.id, -32603, "Bundler unavailable");
  }
}
