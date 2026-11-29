import { decodeFunctionData, isAddress, parseAbi, type Address, type Hex } from "viem";
import { USDC_ADDRESS_BASE } from "@/lib/usdc";

/**
 * What Ruma lets Pimlico sponsor. The dashboard's "Allowed contracts" filters
 * the userOp sender, not the contracts it calls, so the call-target check
 * lives here, in our proxy, before any sponsorship is requested.
 */

/** The only JSON-RPC methods the proxy forwards: a bundler and a paymaster, never a general RPC. */
export const ALLOWED_AA_METHODS: ReadonlySet<string> = new Set([
  "eth_chainId",
  "eth_supportedEntryPoints",
  "eth_estimateUserOperationGas",
  "eth_sendUserOperation",
  "eth_getUserOperationReceipt",
  "eth_getUserOperationByHash",
  "pimlico_getUserOperationGasPrice",
  "pm_getPaymasterStubData",
  "pm_getPaymasterData",
]);

/** Methods that carry a user operation (`params[0]`) the proxy must check before forwarding. */
export const SPONSORED_METHODS: ReadonlySet<string> = new Set(["pm_getPaymasterStubData", "pm_getPaymasterData", "eth_sendUserOperation"]);

/** p2p.me's `placeOrder` needs ~1.5M gas through a 7702 account; p2p.me's own app gives it ~2.1M. */
export const MIN_DIAMOND_CALL_GAS = 2_100_000n;
const GAS_HEADROOM_PERCENT = 130n;

/** The ABI viem's `toSimple7702SmartAccount` encodes calls with. */
const SIMPLE_7702_ABI = parseAbi([
  "function execute(address target, uint256 value, bytes data)",
  "function executeBatch((address target, uint256 value, bytes data)[] calls)",
]);

export interface AaCall {
  to: Address;
  value: bigint;
  data: Hex;
}

/** The diamond (when configured) and Base's USDC. */
export function allowedTargets(env: Record<string, string | undefined> = process.env): Address[] {
  const diamond = env.NEXT_PUBLIC_DIAMOND_ADDRESS?.trim();
  return diamond && isAddress(diamond) ? [diamond as Address, USDC_ADDRESS_BASE] : [USDC_ADDRESS_BASE];
}

/** The calls a Simple7702 user operation makes, or null for calldata it does not recognize. */
export function callsOfUserOperation(callData: Hex): AaCall[] | null {
  try {
    const decoded = decodeFunctionData({ abi: SIMPLE_7702_ABI, data: callData });
    if (decoded.functionName === "execute") {
      const [to, value, data] = decoded.args;
      return [{ to, value, data }];
    }
    return decoded.args[0].map((call) => ({ to: call.target, value: call.value, data: call.data }));
  } catch {
    return null;
  }
}

/** Why a user operation must not be sponsored, or null when it may be. */
export function sponsorshipProblem(callData: Hex, targets: Address[]): string | null {
  const calls = callsOfUserOperation(callData);
  if (!calls || calls.length === 0) return "Unrecognized call";
  const allowed = new Set(targets.map((target) => target.toLowerCase()));
  if (calls.some((call) => !allowed.has(call.to.toLowerCase()))) return "Contract not allowed";
  if (calls.some((call) => call.value > 0n)) return "Value transfers are not sponsored";
  return null;
}

/** The estimate with headroom; never below what the diamond's heaviest call needs. */
export function callGasLimitFor(estimate: bigint, calls: Array<{ to: Address }>, diamond: Address | null): bigint {
  const padded = (estimate * GAS_HEADROOM_PERCENT) / 100n;
  const touchesDiamond = diamond !== null && calls.some((call) => call.to.toLowerCase() === diamond.toLowerCase());
  return touchesDiamond && padded < MIN_DIAMOND_CALL_GAS ? MIN_DIAMOND_CALL_GAS : padded;
}
