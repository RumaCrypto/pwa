import { decodeFunctionData, erc20Abi, type Address, type Hex } from "viem";
import { MIN_CONVERT_USD } from "@/lib/intents/own-wallet/balances";
import { OWN_WALLET_TOKENS, isOwnWalletNetwork, ownWalletChain, type OwnWalletNetwork } from "@/lib/intents/own-wallet/config";
import { GAS_CEILINGS, PIMLICO_PAYMASTER, callsOfUserOperation, type AaCall } from "./policy";

/** What the proxy lets an own-wallet operation on Ethereum, Arbitrum, Optimism or BNB Smart Chain do. */
export type OwnWalletGas = {
  chainId: number;
  /** Tokens Pimlico quotes: a transfer of one pays its gas in that token. */
  gasTokens: Address[];
  /** ERC-20s Pimlico cannot charge in: a single transfer of one is sponsored. Never on Ethereum. */
  sponsoredTokens: Address[];
  /** Most a sponsored operation may cost, in wei, at its gas limits and max fee. */
  sponsoredCostCapWei: bigint;
  /** Erc20 mode ceilings over GAS_CEILINGS and the fee ceiling; the user pays these ops. */
  erc20Ceilings: Partial<Record<string, bigint>>;
};

/** 0.00005 ETH: a token transfer on Arbitrum or Optimism costs far less. */
const SPONSORED_COST_CAP_WEI = 50_000_000_000_000n;
/** 0.0003 BNB, about the same in USD. */
const BSC_SPONSORED_COST_CAP_WEI = 300_000_000_000_000n;
/** Erc20 mode only: the bundler folds the L1 data fee into preVerificationGas, and the user pays it. */
export const OWN_WALLET_ERC20_CEILINGS = { preVerificationGas: 10_000_000n };
/** Ethereum: Base's 1 gwei fee ceiling is under mainnet's busy hours; 100 gwei is a spike. */
export const ETH_ERC20_CEILINGS = { maxFeePerGas: 100_000_000_000n, maxPriorityFeePerGas: 100_000_000_000n };

export function ownWalletGas(network: OwnWalletNetwork): OwnWalletGas {
  const erc20s = OWN_WALLET_TOKENS[network].filter((token) => token.address !== null);
  return {
    chainId: ownWalletChain(network).id,
    gasTokens: erc20s.filter((token) => token.gasToken).map((token) => token.address!),
    // No sponsorship on Ethereum: an ERC-20 Pimlico cannot charge in stays "review".
    sponsoredTokens: network === "eth" ? [] : erc20s.filter((token) => !token.gasToken).map((token) => token.address!),
    sponsoredCostCapWei: network === "bsc" ? BSC_SPONSORED_COST_CAP_WEI : SPONSORED_COST_CAP_WEI,
    erc20Ceilings: network === "eth" ? ETH_ERC20_CEILINGS : OWN_WALLET_ERC20_CEILINGS,
  };
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function erc20Call(call: AaCall) {
  try {
    return decodeFunctionData({ abi: erc20Abi, data: call.data });
  } catch {
    return null;
  }
}

/**
 * How an own-wallet operation's gas is paid, or why it may not go out. Only
 * `transfer` of one allowed token, optionally after `approve(paymaster)` on
 * that same token, or two (a reset to 0 first, for USDT on Ethereum), as
 * withPaymasterApproval builds.
 */
export function ownWalletOperation(
  callData: Hex,
  gas: OwnWalletGas,
): { mode: "sponsored" | "erc20"; token: Address; to: Address; amount: bigint } | { problem: string } {
  const calls = callsOfUserOperation(callData);
  if (!calls || calls.length === 0 || calls.length > 3) return { problem: "Unrecognized call" };
  if (calls.some((call) => call.value > 0n)) return { problem: "Value transfers are not sponsored" };
  const token = calls[calls.length - 1].to;
  if (calls.some((call) => !same(call.to, token))) return { problem: "Contract not allowed" };
  const transfer = erc20Call(calls[calls.length - 1]);
  if (transfer?.functionName !== "transfer") return { problem: "Only a token transfer is allowed" };
  const [to, amount] = transfer.args;
  for (const call of calls.slice(0, -1)) {
    const approval = erc20Call(call);
    if (approval?.functionName !== "approve" || !same(approval.args[0], PIMLICO_PAYMASTER)) return { problem: "Only the paymaster approval is allowed" };
  }
  if (calls.length === 1 && gas.sponsoredTokens.some((t) => same(t, token))) return { mode: "sponsored", token, to, amount };
  if (gas.gasTokens.some((t) => same(t, token))) return { mode: "erc20", token, to, amount };
  return { problem: "Contract not allowed" };
}

/** Sponsored ops per user per day off Base: a conversion or return is one each. */
export const SPONSORED_OPS_PER_DAY = 5;

/** The smallest sponsored transfer: MIN_CONVERT_USD of a stablecoin (the only tokens sponsored). */
export function sponsoredMinimum(token: Address): bigint | null {
  const listed = Object.values(OWN_WALLET_TOKENS)
    .flat()
    .find((t) => t.address !== null && same(t.address, token));
  return listed ? BigInt(MIN_CONVERT_USD) * 10n ** BigInt(listed.decimals) : null;
}

/** Which network /api/aa/rpc serves for its `?network=`: absent is Base; anything else needs the flag. */
export function aaNetworkFrom(param: string | null, ownWalletDeposits: boolean): { network: "base" | OwnWalletNetwork } | { status: 400 | 404 } {
  if (param === null) return { network: "base" };
  if (!ownWalletDeposits) return { status: 404 };
  return isOwnWalletNetwork(param) ? { network: param } : { status: 400 };
}

const quantity = (value: unknown): bigint | null => {
  if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === "string" && /^0x[0-9a-fA-F]+$/.test(value)) return BigInt(value);
  return null;
};

/**
 * The most a user operation can cost in wei, or null without the limits and
 * fee to tell. Missing paymaster limits count at their ceilings, since
 * Pimlico fills them in.
 */
export function maxCostWei(op: Record<string, unknown>): bigint | null {
  let gas = 0n;
  for (const field of ["callGasLimit", "verificationGasLimit", "preVerificationGas"]) {
    const value = quantity(op[field]);
    if (value === null) return null;
    gas += value;
  }
  for (const field of ["paymasterVerificationGasLimit", "paymasterPostOpGasLimit"]) {
    gas += op[field] === undefined ? GAS_CEILINGS[field] : (quantity(op[field]) ?? GAS_CEILINGS[field]);
  }
  const fee = quantity(op.maxFeePerGas);
  return fee === null ? null : gas * fee;
}
