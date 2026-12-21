import type { Address, Chain } from "viem";
import { arbitrum, bsc, mainnet, optimism } from "viem/chains";

export type OwnWalletNetwork = "eth" | "arb" | "op" | "bsc";

export const OWN_WALLET_NETWORKS: readonly OwnWalletNetwork[] = ["eth", "arb", "op", "bsc"];

export function isOwnWalletNetwork(id: string): id is OwnWalletNetwork {
  return (OWN_WALLET_NETWORKS as readonly string[]).includes(id);
}

/** The coin gas is paid in. */
export const NATIVE_SYMBOL: Record<OwnWalletNetwork, "ETH" | "BNB"> = { eth: "ETH", arb: "ETH", op: "ETH", bsc: "BNB" };

export type ConvertMode = "auto" | "manual";

/** Manual is the default: converting on detection is opt-in. */
export function convertModeFrom(value: string | undefined): ConvertMode {
  return value === "auto" ? "auto" : "manual";
}

export const CONVERT_MODE: ConvertMode = convertModeFrom(process.env.NEXT_PUBLIC_OWN_WALLET_CONVERT_MODE);

export interface OwnWalletToken {
  symbol: "USDC" | "USDT" | "USDT0" | "ETH" | "BNB";
  /** null is the native coin (ETH, or BNB on BNB Smart Chain). */
  address: Address | null;
  decimals: number;
  /** Pimlico quotes this token, so it can pay its own gas. */
  gasToken: boolean;
  /** Reverts an approval over a non-zero allowance (USDT on Ethereum): approve 0 first. */
  resetsApproval?: boolean;
}

// Checked against Aurora's token list and pimlico_getTokenQuotes (arb/op 2026-12-02, eth 2026-12-03, bsc 2026-12-20).
export const OWN_WALLET_TOKENS: Record<OwnWalletNetwork, readonly OwnWalletToken[]> = {
  // Aurora lists USDC, USDT and ETH; Pimlico quotes USDC and USDT. No USDT0 on Ethereum.
  eth: [
    { symbol: "USDC", address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", decimals: 6, gasToken: true },
    { symbol: "USDT", address: "0xdAC17F958D2ee523a2206206994597C13D831ec7", decimals: 6, gasToken: true, resetsApproval: true },
    { symbol: "ETH", address: null, decimals: 18, gasToken: false },
  ],
  arb: [
    { symbol: "USDC", address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", decimals: 6, gasToken: true },
    // Arbitrum's USDT became USDT0 at the same contract.
    { symbol: "USDT0", address: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9", decimals: 6, gasToken: true },
    { symbol: "ETH", address: null, decimals: 18, gasToken: false },
  ],
  op: [
    { symbol: "USDC", address: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85", decimals: 6, gasToken: true },
    { symbol: "USDT", address: "0x94b008aA00579c1307B0EF2c499aD98a8ce58e58", decimals: 6, gasToken: true },
    // Pimlico has no quote for USDT0 on Optimism.
    { symbol: "USDT0", address: "0x01bFF41798a0BcF287b996046Ca68b395DbC1071", decimals: 6, gasToken: false },
    { symbol: "ETH", address: null, decimals: 18, gasToken: false },
  ],
  // 18 decimals, not 6. Pimlico has no quote for USDC here.
  bsc: [
    { symbol: "USDC", address: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", decimals: 18, gasToken: false },
    { symbol: "USDT", address: "0x55d398326f99059fF775485246999027B3197955", decimals: 18, gasToken: true },
    { symbol: "BNB", address: null, decimals: 18, gasToken: false },
  ],
};

const CHAINS: Record<OwnWalletNetwork, Chain> = { eth: mainnet, arb: arbitrum, op: optimism, bsc };

export function ownWalletChain(network: OwnWalletNetwork): Chain {
  return CHAINS[network];
}

/** The network and token a route names, or null when it names none we watch. */
export function ownWalletToken(network: string, symbol: string): { network: OwnWalletNetwork; token: OwnWalletToken } | null {
  if (!isOwnWalletNetwork(network)) return null;
  const token = OWN_WALLET_TOKENS[network].find((t) => t.symbol === symbol);
  return token ? { network, token } : null;
}
