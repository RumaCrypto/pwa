import { decodeFunctionData, isAddress, isHex, parseAbi, toFunctionSelector, type Address, type Hex } from "viem";
import { recoverAuthorizationAddress } from "viem/utils";
import { USDC_ADDRESS_BASE, erc20TransferAbi } from "@/lib/usdc";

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
  "pimlico_getTokenQuotes",
  // Answered by the proxy itself, never forwarded.
  "ruma_getGasMode",
  "ruma_getSponsoredTokens",
]);

/** Methods that carry a user operation (`params[0]`) the proxy must check before forwarding. */
export const SPONSORED_METHODS: ReadonlySet<string> = new Set(["pm_getPaymasterStubData", "pm_getPaymasterData", "eth_sendUserOperation"]);

/** The only entry point Ruma's user operations use (viem's Simple7702 account is built for 0.8). */
export const ENTRY_POINT_08: Address = "0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108";
/** Pimlico's singleton paymaster: sponsorship and ERC-20 gas use the same contract. */
export const PIMLICO_PAYMASTER: Address = "0x888888888888Ec68A58AB8094Cc1AD20Ba3D2402";
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

/**
 * Who pays for a user operation, read from its paymaster fields. The singleton
 * paymaster's mode is the first byte of `paymasterData` shifted right once:
 * 0 is sponsored (verifying), 1 is ERC-20. Anything else cannot be trusted.
 */
export function paymasterModeOf(op: Record<string, unknown>): "sponsored" | "erc20" | "none" | "unknown" {
  const paymaster = op.paymaster;
  if (paymaster === undefined || paymaster === null || (typeof paymaster === "string" && paymaster.toLowerCase() === ZERO_ADDRESS)) return "none";
  if (typeof paymaster !== "string" || paymaster.toLowerCase() !== PIMLICO_PAYMASTER.toLowerCase()) return "unknown";
  const data = op.paymasterData;
  if (typeof data !== "string" || !/^0x([0-9a-fA-F]{2})+$/.test(data)) return "unknown";
  const mode = parseInt(data.slice(2, 4), 16) >> 1;
  return mode === 0 ? "sponsored" : mode === 1 ? "erc20" : "unknown";
}

/** viem's Simple7702 account (EntryPoint 0.8) that a user's EOA delegates to. */
export const SIMPLE_7702_IMPLEMENTATION: Address = "0xe6Cae83BdE06E4c305530e199D7217f42808555B";
/** The code an EOA carries once it delegates to the Simple7702 account. */
export const DELEGATED_TO_SIMPLE_7702 = `0xef0100${SIMPLE_7702_IMPLEMENTATION.slice(2).toLowerCase()}`;
/**
 * EntryPoint 0.8's marker for "this sender is a 7702 account" in place of a
 * factory. viem sends the short form for an already-delegated wallet.
 */
const EIP7702_FACTORY_MARKERS = new Set(["0x7702000000000000000000000000000000000000", "0x7702"]);
const BASE_CHAIN_ID = 8453;

/** Ceilings well above what Ruma's calls use, so an attacker cannot inflate a sponsored op's cost. */
export const GAS_CEILINGS: Readonly<Record<string, bigint>> = {
  callGasLimit: 3_000_000n,
  verificationGasLimit: 600_000n,
  preVerificationGas: 2_000_000n,
  paymasterVerificationGasLimit: 600_000n,
  paymasterPostOpGasLimit: 600_000n,
};
/** 1 gwei: over 100× Base's usual fee. */
const FEE_CEILING = 1_000_000_000n;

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

/** p2p.me's diamond, or null when it is not configured. */
export function diamondAddress(env: Record<string, string | undefined> = process.env): Address | null {
  const diamond = env.NEXT_PUBLIC_DIAMOND_ADDRESS?.trim();
  return diamond && isAddress(diamond) ? (diamond as Address) : null;
}

/** Ruma's treasury, where its fees go, or null. */
export function treasuryAddress(env: Record<string, string | undefined> = process.env): Address | null {
  const treasury = env.NEXT_PUBLIC_RUMA_TREASURY_ADDRESS?.trim();
  return treasury && isAddress(treasury) ? (treasury as Address) : null;
}

/** The diamond (when configured) and Base's USDC. */
export function allowedTargets(env: Record<string, string | undefined> = process.env): Address[] {
  const diamond = diamondAddress(env);
  return diamond ? [diamond, USDC_ADDRESS_BASE] : [USDC_ADDRESS_BASE];
}

/**
 * The diamond's `setSellOrderUpiWithFiat`, copied from the p2p.me SDK's
 * ORDER_FLOW facet ABI (dist/orders.mjs), which the SDK does not export.
 */
const SET_SELL_ORDER_UPI_WITH_FIAT = {
  inputs: [
    { internalType: "uint256", name: "_orderId", type: "uint256" },
    { internalType: "string", name: "_userEncUpi", type: "string" },
    { internalType: "uint256", name: "_updatedFiatAmount", type: "uint256" },
  ],
  name: "setSellOrderUpiWithFiat",
  outputs: [],
  stateMutability: "nonpayable",
  type: "function",
} as const;
export const SET_SELL_ORDER_UPI_SELECTOR: Hex = toFunctionSelector(SET_SELL_ORDER_UPI_WITH_FIAT);

/**
 * Whether a user operation sends a sell order's payout details: one
 * `setSellOrderUpiWithFiat` call to the diamond, optionally preceded by a
 * USDC transfer of Ruma's fee to the treasury. Ruma always sponsors it, since
 * a merchant has already accepted the order and charging USDC the user may
 * not have would strand it.
 */
export function isPayoutDetailsCall(callData: Hex, diamond: Address | null, treasury: Address | null): boolean {
  if (!diamond) return false;
  const calls = callsOfUserOperation(callData);
  if (!calls || calls.length === 0 || calls.length > 2) return false;
  const upi = calls[calls.length - 1];
  const isUpi = upi.to.toLowerCase() === diamond.toLowerCase() && upi.value === 0n && upi.data.slice(0, 10).toLowerCase() === SET_SELL_ORDER_UPI_SELECTOR;
  if (!isUpi) return false;
  return calls.length === 1 || isFeeToTreasury(calls[0], treasury);
}

/** 1 cent: the least Ruma charges, and above what the transfer's gas costs. */
const MIN_SPONSORED_FEE = 10_000n;

/**
 * Whether a user operation only sends Ruma's fee to the treasury, as a QR
 * payment does once it completes. Ruma sponsors it, so the fee costs the user
 * no gas; the minimum keeps dust transfers from spending Ruma's.
 */
export function isFeePayment(callData: Hex, treasury: Address | null): boolean {
  const calls = callsOfUserOperation(callData);
  return calls?.length === 1 && isFeeToTreasury(calls[0], treasury, MIN_SPONSORED_FEE);
}

function isFeeToTreasury(call: AaCall, treasury: Address | null, minimum = 1n): boolean {
  if (!treasury || call.to.toLowerCase() !== USDC_ADDRESS_BASE.toLowerCase() || call.value !== 0n) return false;
  try {
    const { functionName, args } = decodeFunctionData({ abi: erc20TransferAbi, data: call.data });
    return functionName === "transfer" && args[0].toLowerCase() === treasury.toLowerCase() && args[1] >= minimum;
  } catch {
    return false;
  }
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

const quantity = (value: unknown): bigint | null => {
  if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === "string" && isHex(value)) return value === "0x" ? 0n : BigInt(value);
  return null;
};

/**
 * What is wrong with a user operation's shape before anything about its calls:
 * it must use EntryPoint 0.8, deploy nothing, delegate (if at all) only to the
 * Simple7702 account on Base (on `chainId` off Base), and keep gas and fees
 * within ceilings. Without this, the callData check would mean nothing: a
 * sender running its own code could make `execute()` do anything.
 */
export function userOperationShapeProblem(
  op: Record<string, unknown>,
  entryPoint: unknown,
  chainId?: number,
  /** Per-network overrides of GAS_CEILINGS and of the fee ceiling (maxFeePerGas, maxPriorityFeePerGas). */
  ceilings: Partial<Record<string, bigint>> = {},
): string | null {
  if (typeof entryPoint !== "string" || entryPoint.toLowerCase() !== ENTRY_POINT_08.toLowerCase()) return "Entry point not allowed";

  const factory = op.factory;
  const noFactory = factory === undefined || factory === null || factory === "0x";
  // viem sends the short "0x7702"; the padded form is what EntryPoint 0.8 itself uses.
  const markerOnly =
    typeof factory === "string" && EIP7702_FACTORY_MARKERS.has(factory.toLowerCase()) && (op.factoryData === undefined || op.factoryData === "0x");
  if (!(noFactory || markerOnly)) return "Factory not allowed";
  if (op.initCode !== undefined && op.initCode !== "0x") return "Factory not allowed";

  const auth = op.eip7702Auth as Record<string, unknown> | undefined | null;
  if (auth) {
    const chainIdOf = quantity(auth.chainId);
    const toSimple = typeof auth.address === "string" && auth.address.toLowerCase() === SIMPLE_7702_IMPLEMENTATION.toLowerCase();
    // Off Base (`chainId` given), only that chain's own id.
    const allowed = chainId === undefined ? chainIdOf === BigInt(BASE_CHAIN_ID) || chainIdOf === 0n : chainIdOf === BigInt(chainId);
    if (!toSimple || !allowed) return "Delegation not allowed";
  }

  for (const [field, ceiling] of Object.entries(GAS_CEILINGS)) {
    if (op[field] === undefined) continue;
    const value = quantity(op[field]);
    if (value === null || value > (ceilings[field] ?? ceiling)) return "Gas limits too high";
  }
  for (const field of ["maxFeePerGas", "maxPriorityFeePerGas"]) {
    if (op[field] === undefined) continue;
    const value = quantity(op[field]);
    if (value === null || value > (ceilings[field] ?? FEE_CEILING)) return "Fees too high";
  }
  return null;
}

/**
 * Whether the sender really runs the Simple7702 account: either the operation
 * carries a 7702 authorization signed by the sender itself, for its current
 * nonce, or the sender's code already delegates there. Reads the chain.
 */
export async function delegationProblem(
  op: Record<string, unknown>,
  chain: { getCode(address: Address): Promise<Hex | undefined>; getNonce(address: Address): Promise<number> },
): Promise<string | null> {
  const sender = op.sender as Address;
  const auth = op.eip7702Auth as Record<string, unknown> | undefined | null;
  if (!auth) {
    const code = await chain.getCode(sender);
    return code?.toLowerCase() === DELEGATED_TO_SIMPLE_7702 ? null : "Wallet does not run the sponsored account";
  }

  const chainId = quantity(auth.chainId);
  const nonce = quantity(auth.nonce);
  const yParity = quantity(auth.yParity);
  if (chainId === null || nonce === null || yParity === null || !isHex(auth.r) || !isHex(auth.s)) return "Invalid delegation";
  let signer: Address;
  try {
    signer = await recoverAuthorizationAddress({
      authorization: { address: SIMPLE_7702_IMPLEMENTATION, chainId: Number(chainId), nonce: Number(nonce), r: auth.r, s: auth.s, yParity: Number(yParity) },
    });
  } catch {
    return "Invalid delegation";
  }
  if (signer.toLowerCase() !== sender.toLowerCase()) return "Delegation not signed by the sender";
  if (BigInt(await chain.getNonce(sender)) !== nonce) return "Stale delegation";
  return null;
}
