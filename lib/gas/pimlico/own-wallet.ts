import { decodeFunctionData, erc20Abi, type Address, type Hex } from "viem";
import { OWN_WALLET_TOKENS, ownWalletChain, type OwnWalletNetwork } from "@/lib/intents/own-wallet/config";
import { PIMLICO_PAYMASTER, callsOfUserOperation, type AaCall } from "./policy";

/** What the proxy lets an own-wallet operation on Arbitrum or Optimism do. */
export type OwnWalletGas = {
  chainId: number;
  /** Tokens Pimlico quotes: a transfer of one pays its gas in that token. */
  gasTokens: Address[];
  /** ERC-20s Pimlico cannot charge in: a single transfer of one is sponsored. */
  sponsoredTokens: Address[];
};

export function ownWalletGas(network: OwnWalletNetwork): OwnWalletGas {
  const erc20s = OWN_WALLET_TOKENS[network].filter((token) => token.address !== null);
  return {
    chainId: ownWalletChain(network).id,
    gasTokens: erc20s.filter((token) => token.gasToken).map((token) => token.address!),
    sponsoredTokens: erc20s.filter((token) => !token.gasToken).map((token) => token.address!),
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
 * that same token (what withPaymasterApproval builds).
 */
export function ownWalletOperation(callData: Hex, gas: OwnWalletGas): { mode: "sponsored" | "erc20"; token: Address } | { problem: string } {
  const calls = callsOfUserOperation(callData);
  if (!calls || calls.length === 0 || calls.length > 2) return { problem: "Unrecognized call" };
  if (calls.some((call) => call.value > 0n)) return { problem: "Value transfers are not sponsored" };
  const token = calls[calls.length - 1].to;
  if (calls.some((call) => !same(call.to, token))) return { problem: "Contract not allowed" };
  if (erc20Call(calls[calls.length - 1])?.functionName !== "transfer") return { problem: "Only a token transfer is allowed" };
  if (calls.length === 2) {
    const approval = erc20Call(calls[0]);
    if (approval?.functionName !== "approve" || !same(approval.args[0], PIMLICO_PAYMASTER)) return { problem: "Only the paymaster approval is allowed" };
  }
  if (calls.length === 1 && gas.sponsoredTokens.some((t) => same(t, token))) return { mode: "sponsored", token };
  if (gas.gasTokens.some((t) => same(t, token))) return { mode: "erc20", token };
  return { problem: "Contract not allowed" };
}

/** Which network /api/aa/rpc serves for its `?network=`: absent is Base; anything else needs the flag. */
export function aaNetworkFrom(param: string | null, ownWalletDeposits: boolean): { network: "base" | OwnWalletNetwork } | { status: 400 | 404 } {
  if (param === null) return { network: "base" };
  if (!ownWalletDeposits) return { status: 404 };
  return param === "arb" || param === "op" ? { network: param } : { status: 400 };
}
