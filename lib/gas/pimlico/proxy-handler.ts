import { isAddress, isHex, type Address, type Hex } from "viem";
import { gasModeFor, type FreeOpsStore } from "./gas-mode";
import { maxCostWei, ownWalletOperation, sponsoredMinimum, type OwnWalletGas } from "./own-wallet";
import { ALLOWED_AA_METHODS, ENTRY_POINT_08, SPONSORED_METHODS, isFeePayment, isPayoutDetailsCall, paymasterModeOf, delegationProblem, sponsorshipProblem, userOperationShapeProblem } from "./policy";

export type JsonRpcRequest = { jsonrpc: "2.0"; id: number | string; method: string; params?: unknown[] };

interface AaProxyCommonDeps {
  /** Whether `address` is the caller's Privy embedded wallet. */
  ownsWallet(userId: string, address: string): Promise<boolean>;
  getCode(address: Address): Promise<Hex | undefined>;
  getNonce(address: Address): Promise<number>;
  /** Sends the request to Pimlico and returns its JSON-RPC response as it is. */
  forward(body: JsonRpcRequest): Promise<unknown>;
}

/** Ethereum, Arbitrum or Optimism: own-wallet transfers only, no free operations. */
export interface OwnWalletAaProxyDeps extends AaProxyCommonDeps {
  ownWallet: OwnWalletGas;
  /** PIMLICO_OWN_WALLET_POLICY_ID, never Base's; null sponsors nothing. */
  policyId: string | null;
  /** The sender's on-chain balance of `token`. */
  balanceOf(token: Address, owner: Address): Promise<bigint>;
  /** Takes one of the user's sponsored operations for today; false when none are left. */
  sponsoredToday(userId: string): Promise<boolean>;
}

/** Base. */
export interface AaProxyDeps extends AaProxyCommonDeps {
  /** Ruma's Pimlico sponsorship policy; used for a user's free operations, whatever the client sends. */
  policyId: string;
  /** Contracts a sponsored call may target. */
  targets: Address[];
  /** p2p.me's diamond: its payout-details call is always sponsored (see isPayoutDetailsCall). */
  diamond: Address | null;
  /** Ruma's treasury: a fee to it is sponsored, alone or with the payout details. */
  treasury: Address | null;
  /** How many sponsored operations each user has had. */
  freeOps: FreeOpsStore;
  /** Operations sponsored per user before gas is paid in USDC (PIMLICO_FREE_OPS). */
  freeOpsLimit: number;
  /** The ERC-20 (USDC) a user pays gas in once the free operations are used. */
  token: Address;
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
 * Paymaster error codes that say nothing about whether this user may be
 * sponsored: invalid params (-32602), Pimlico failing (-32603), a rate limit
 * (-32005) and ERC-7769's simulation errors. Any other error on a sponsored
 * request is read as a policy refusal. The real Pimlico policy-refusal code
 * is confirmed in the mainnet test.
 */
const NOT_A_POLICY_REFUSAL: ReadonlySet<number> = new Set([-32602, -32603, -32005, -32500, -32501, -32502, -32503, -32504, -32505, -32506, -32507, -32521]);

type RpcAnswer = { result?: unknown; error?: unknown } | null;
/** The JSON-RPC error of an answer, or null when it has none. */
function errorOf(answer: unknown): { code?: unknown } | null {
  const error = (answer as RpcAnswer)?.error;
  return error && typeof error === "object" ? error : null;
}

async function quietly(what: string, update: () => Promise<void>) {
  try {
    await update();
  } catch (error) {
    console.error(`[aa-proxy] ${what} failed:`, error instanceof Error ? error.message : "unknown");
  }
}

/**
 * Updates the user's counts from Pimlico's answer to a sponsored paymaster
 * request: signed data counts toward the issuance cap, and a policy refusal
 * means this user cannot be sponsored, so the rest go to USDC. Never throws:
 * the answer must still reach the client.
 */
async function settlePaymaster(method: string, answer: unknown, userId: string, freeOps: FreeOpsStore) {
  const error = errorOf(answer);
  if (error) {
    if (typeof error.code === "number" && NOT_A_POLICY_REFUSAL.has(error.code)) return;
    await quietly("exhausting free operations", () => freeOps.exhaust(userId));
  }
}

/** Sponsored for a nonce that already got sponsored data, or while free operations are left. */
async function gasModeOf(userId: string, freeOps: FreeOpsStore, limit: number, nonce: string | null) {
  if (nonce !== null && (await freeOps.has(userId, nonce))) return "sponsored";
  return gasModeFor(await freeOps.used(userId), limit);
}

const alwaysSponsored = (callData: Hex, deps: Pick<AaProxyDeps, "diamond" | "treasury">) =>
  isPayoutDetailsCall(callData, deps.diamond, deps.treasury) || isFeePayment(callData, deps.treasury);

/** A user operation nonce as a canonical decimal string, or null. */
function nonceOf(value: unknown): string | null {
  return typeof value === "string" && /^0x[0-9a-fA-F]{1,64}$/.test(value) ? BigInt(value).toString() : null;
}

/**
 * Checks one bundler/paymaster request from the client and forwards it to
 * Pimlico. A request that carries a user operation is sponsored only when its
 * sender is one of the caller's wallets and every call it makes goes to an
 * allowed contract. Always answers with a JSON-RPC object; never throws.
 */
export async function handleAaRpc(body: unknown, userId: string, deps: AaProxyDeps | OwnWalletAaProxyDeps): Promise<unknown> {
  const request = parseRequest(body);
  if (!request) return rpcError(null, -32600, "Invalid request");
  if (!ALLOWED_AA_METHODS.has(request.method)) return rpcError(request.id, -32601, "Method not allowed");
  if ("ownWallet" in deps) return handleOwnWalletRpc(request, userId, deps);
  if (request.method === "ruma_getSponsoredTokens") return rpcError(request.id, -32601, "Method not allowed");

  if (request.method === "ruma_getGasMode") {
    const sender = request.params?.[0];
    if (typeof sender !== "string" || !isAddress(sender)) return rpcError(request.id, -32602, "Invalid address");
    // Optional: the operation's callData, so an always-sponsored operation can say so.
    const callData = request.params?.[1];
    if (callData !== undefined && (typeof callData !== "string" || !isHex(callData))) return rpcError(request.id, -32602, "Invalid call data");
    // Optional: the operation's nonce, so a retry of an operation already counted stays free.
    const nonce = request.params?.[2];
    if (nonce !== undefined && nonceOf(nonce) === null) return rpcError(request.id, -32602, "Invalid nonce");
    if (!(await deps.ownsWallet(userId, sender))) return refused(request.id, "not your wallet");
    const mode =
      callData !== undefined && alwaysSponsored(callData, deps) ? "sponsored" : await gasModeOf(userId, deps.freeOps, deps.freeOpsLimit, nonceOf(nonce));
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
  let exempt = false;
  let nonce: string | null = null;
  if (SPONSORED_METHODS.has(request.method)) {
    const op = request.params?.[0] as { sender?: unknown; callData?: unknown; nonce?: unknown } | undefined;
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
    // Payout details and Ruma's fee are always sponsored and never count as a free operation.
    exempt = alwaysSponsored(op.callData, deps);
    nonce = nonceOf(op.nonce);
    if (!exempt && nonce === null) return rpcError(request.id, -32602, "Invalid nonce");
    sponsored = exempt || (await gasModeOf(userId, deps.freeOps, deps.freeOpsLimit, nonce)) === "sponsored";
    if (request.method === "eth_sendUserOperation") {
      // Sponsored data is only ever given for a counted nonce; the send must be that one.
      const paid = paymasterModeOf(op as Record<string, unknown>);
      if (paid === "unknown") return refused(request.id, "unsupported paymaster");
      if (paid === "sponsored" && !exempt && !(await deps.freeOps.has(userId, nonce!))) return refused(request.id, "free operations used up");
    }
    if (PAYMASTER_METHODS.has(request.method)) {
      const params = [...(request.params ?? [])];
      params[CONTEXT_PARAM] = sponsored ? { sponsorshipPolicyId: deps.policyId } : { token: deps.token };
      forwarded = { ...request, params };
    }
  }

  // Signed sponsored data counts its nonce first, atomically, so concurrent requests cannot share the last free operation.
  let claimed = false;
  if (sponsored && !exempt && request.method === "pm_getPaymasterData") {
    let claim: { added: boolean; used: number };
    try {
      claim = await deps.freeOps.claim(userId, nonce!);
    } catch (error) {
      console.error("[aa-proxy] counting a free operation failed:", error instanceof Error ? error.message : "unknown");
      return refused(request.id, "could not check free operations");
    }
    claimed = claim.added;
    if (claimed && claim.used > deps.freeOpsLimit) {
      await quietly("undoing a free operation", () => deps.freeOps.unclaim(userId, nonce!));
      return refused(request.id, "free operations used up");
    }
  }

  try {
    const answer = await deps.forward(forwarded);
    // No data was given, so the nonce stays free for a retry.
    if (claimed && errorOf(answer)) await quietly("undoing a free operation", () => deps.freeOps.unclaim(userId, nonce!));
    if (sponsored && !exempt && PAYMASTER_METHODS.has(request.method)) await settlePaymaster(request.method, answer, userId, deps.freeOps);
    return answer;
  } catch (error) {
    console.error("[aa-proxy] forwarding to Pimlico failed:", error instanceof Error ? error.message : "unknown");
    if (claimed) await quietly("undoing a free operation", () => deps.freeOps.unclaim(userId, nonce!));
    if (request.method === "eth_sendUserOperation") return rpcError(request.id, OUTCOME_UNKNOWN_CODE, "Bundler outcome unknown");
    return rpcError(request.id, -32603, "Bundler unavailable");
  }
}

/**
 * Why a sponsored own-wallet operation must not be sponsored: no policy, a
 * transfer to itself, under the minimum or not of the whole balance, or a
 * cost over the cap. The stub comes before the gas estimate, so only signed
 * data and the send need the limits.
 */
async function sponsoredProblem(
  method: string,
  op: Record<string, unknown>,
  operation: { token: Address; to: Address; amount: bigint },
  deps: OwnWalletAaProxyDeps,
): Promise<string | null> {
  if (deps.policyId === null) return "not sponsored on this network";
  if (operation.amount === 0n) return "empty transfer";
  if (operation.to.toLowerCase() === (op.sender as string).toLowerCase()) return "transfer to itself";
  const minimum = sponsoredMinimum(operation.token);
  if (minimum === null || operation.amount < minimum) return "amount below the minimum";
  const cost = maxCostWei(op);
  if (cost === null ? method !== "pm_getPaymasterStubData" : cost > deps.ownWallet.sponsoredCostCapWei) {
    return cost === null ? "gas limits missing" : "cost too high";
  }
  // Conversions and returns of a sponsored token always send all of it.
  if ((await deps.balanceOf(operation.token, op.sender as Address)) !== operation.amount) return "must send the whole balance";
  return null;
}

/** The token a client named in its paymaster context, undefined when it named none. */
function contextToken(context: unknown): unknown {
  return context && typeof context === "object" ? (context as { token?: unknown }).token : undefined;
}

/**
 * Ethereum, Arbitrum and Optimism: gas is paid in the token being sent, or
 * sponsored (never on Ethereum) for a single transfer of a token Pimlico cannot charge in. Free operations are
 * Base's alone: their counter is never read or written here.
 */
async function handleOwnWalletRpc(request: JsonRpcRequest, userId: string, deps: OwnWalletAaProxyDeps): Promise<unknown> {
  const gas = deps.ownWallet;
  const isGasToken = (token: unknown) => typeof token === "string" && gas.gasTokens.some((t) => t.toLowerCase() === token.toLowerCase());

  // Which tokens' transfers this network sponsors, so the app knows before offering them.
  if (request.method === "ruma_getSponsoredTokens") {
    return { jsonrpc: "2.0" as const, id: request.id, result: { tokens: deps.policyId === null ? [] : gas.sponsoredTokens } };
  }

  if (request.method === "ruma_getGasMode") {
    const sender = request.params?.[0];
    if (typeof sender !== "string" || !isAddress(sender)) return rpcError(request.id, -32602, "Invalid address");
    const callData = request.params?.[1];
    if (callData !== undefined && (typeof callData !== "string" || !isHex(callData))) return rpcError(request.id, -32602, "Invalid call data");
    if (!(await deps.ownsWallet(userId, sender))) return refused(request.id, "not your wallet");
    const operation = callData === undefined ? null : ownWalletOperation(callData, gas);
    const sponsorable = deps.policyId !== null && operation !== null && "mode" in operation && operation.mode === "sponsored" && operation.amount > 0n;
    const mode = sponsorable ? "sponsored" : "erc20";
    return { jsonrpc: "2.0" as const, id: request.id, result: { mode } };
  }

  if (request.method === "pimlico_getTokenQuotes") {
    const tokens = (request.params?.[0] as { tokens?: unknown } | undefined)?.tokens;
    const entryPoint = request.params?.[1];
    const oneGasToken = Array.isArray(tokens) && tokens.length === 1 && isGasToken(tokens[0]);
    if (!oneGasToken || typeof entryPoint !== "string" || entryPoint.toLowerCase() !== ENTRY_POINT_08.toLowerCase()) {
      return rpcError(request.id, -32602, "Invalid token quote request");
    }
  }

  let forwarded = request;
  if (SPONSORED_METHODS.has(request.method)) {
    const op = request.params?.[0] as { sender?: unknown; callData?: unknown } | undefined;
    if (!op || typeof op.sender !== "string" || !isAddress(op.sender) || typeof op.callData !== "string" || !isHex(op.callData)) {
      return rpcError(request.id, -32602, "Invalid user operation");
    }
    if (!(await deps.ownsWallet(userId, op.sender))) return refused(request.id, "not your wallet");
    const operation = ownWalletOperation(op.callData, gas);
    if ("problem" in operation) return refused(request.id, operation.problem);
    const sponsored = operation.mode === "sponsored";
    const ceilings = sponsored ? {} : gas.erc20Ceilings;
    const shape = userOperationShapeProblem(op as Record<string, unknown>, request.params?.[1], gas.chainId, ceilings);
    if (shape) return refused(request.id, shape);
    if (sponsored) {
      const problem = await sponsoredProblem(request.method, op as Record<string, unknown>, operation, deps).catch(() => "Could not check the balance");
      if (problem) return refused(request.id, problem);
    }
    const delegation = await delegationProblem(op as Record<string, unknown>, deps).catch(() => "Could not check the wallet");
    if (delegation) return refused(request.id, delegation);
    // Counted when signed data is handed out: that alone is enough to send.
    if (sponsored && request.method === "pm_getPaymasterData") {
      const allowed = await deps.sponsoredToday(userId).catch(() => null);
      if (allowed === null) return refused(request.id, "could not check the daily limit");
      if (!allowed) return refused(request.id, "daily limit reached");
    }

    if (request.method === "eth_sendUserOperation") {
      const paid = paymasterModeOf(op as Record<string, unknown>);
      if (paid === "unknown") return refused(request.id, "unsupported paymaster");
      if (paid === "sponsored" && !sponsored) return refused(request.id, "not sponsored");
    }
    if (PAYMASTER_METHODS.has(request.method)) {
      const params = [...(request.params ?? [])];
      const asked = contextToken(params[CONTEXT_PARAM]);
      // Gas is paid in the token being sent, never one the client picks.
      if (asked !== undefined && (typeof asked !== "string" || asked.toLowerCase() !== operation.token.toLowerCase())) {
        return refused(request.id, "gas token must be the token sent");
      }
      params[CONTEXT_PARAM] = sponsored ? { sponsorshipPolicyId: deps.policyId } : { token: operation.token };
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
