import type { Address, Chain } from "viem";
import { arbitrum, optimism } from "viem/chains";
import type { NetworkId } from "../networks";

export type OwnWalletNetwork = "arb" | "op";

export const OWN_WALLET_NETWORKS: readonly OwnWalletNetwork[] = ["arb", "op"];

export function isOwnWalletNetwork(id: NetworkId): id is OwnWalletNetwork {
  return id === "arb" || id === "op";
}

export type ConvertMode = "auto" | "manual";

/** Manual is the default: converting on detection is opt-in. */
export function convertModeFrom(value: string | undefined): ConvertMode {
  return value === "auto" ? "auto" : "manual";
}

export const CONVERT_MODE: ConvertMode = convertModeFrom(process.env.NEXT_PUBLIC_OWN_WALLET_CONVERT_MODE);

export interface OwnWalletToken {
  symbol: "USDC" | "USDT" | "USDT0" | "ETH";
  /** null is native ETH. */
  address: Address | null;
  decimals: number;
  /** Pimlico quotes this token, so it can pay its own gas. */
  gasToken: boolean;
}

// Checked against Aurora's token list and pimlico_getTokenQuotes (2026-12-02).
export const OWN_WALLET_TOKENS: Record<OwnWalletNetwork, readonly OwnWalletToken[]> = {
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
};

export function ownWalletChain(network: OwnWalletNetwork): Chain {
  return network === "arb" ? arbitrum : optimism;
}

/** The network and token a route names, or null when it names none we watch. */
export function ownWalletToken(network: string, symbol: string): { network: OwnWalletNetwork; token: OwnWalletToken } | null {
  if (network !== "arb" && network !== "op") return null;
  const token = OWN_WALLET_TOKENS[network].find((t) => t.symbol === symbol);
  return token ? { network, token } : null;
}
