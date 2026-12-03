import { erc20Abi, formatUnits, parseEther } from "viem";
import type { Address, PublicClient } from "viem";
import type { IntentsToken } from "../networks";
import { OWN_WALLET_TOKENS, type OwnWalletNetwork, type OwnWalletToken } from "./config";

/** Below this the network cost eats the deposit. */
export const MIN_CONVERT_USD = 1;

/** Default ETH kept back for gas when converting or returning. */
export const ETH_GAS_RESERVE: bigint = parseEther("0.0002");

export interface OwnWalletBalance {
  network: OwnWalletNetwork;
  token: OwnWalletToken;
  amount: bigint;
}

/** Per network, the ERC-20s whose transfers /api/aa/rpc sponsors (see `ruma_getSponsoredTokens`). */
export type Sponsorship = Record<OwnWalletNetwork, readonly Address[]>;

/** ETH and Pimlico's gas tokens pay their own gas; any other ERC-20 only if it is sponsored there. */
export function canPayGas(network: OwnWalletNetwork, token: OwnWalletToken, sponsorship: Sponsorship): boolean {
  if (token.address === null || token.gasToken) return true;
  return sponsorship[network].some((a) => a.toLowerCase() === token.address!.toLowerCase());
}

export type BalanceStatus = { kind: "convertible"; assetId: string; priceUsd: number } | { kind: "review" } | { kind: "dust" };

/** One multicall for the ERC-20s plus getBalance for ETH; zero balances are dropped. */
export async function readOwnWalletBalances(
  client: Pick<PublicClient, "multicall" | "getBalance">,
  network: OwnWalletNetwork,
  owner: Address,
): Promise<OwnWalletBalance[]> {
  const tokens = OWN_WALLET_TOKENS[network];
  const erc20s = tokens.filter((t) => t.address !== null);
  const [calls, eth] = await Promise.all([
    client.multicall({
      allowFailure: true,
      contracts: erc20s.map((t) => ({ address: t.address!, abi: erc20Abi, functionName: "balanceOf", args: [owner] }) as const),
    }),
    tokens.some((t) => t.address === null) ? client.getBalance({ address: owner }) : Promise.resolve(0n),
  ]);

  const out: OwnWalletBalance[] = [];
  erc20s.forEach((token, i) => {
    const call = calls[i];
    if (call?.status === "success" && (call.result as bigint) > 0n) out.push({ network, token, amount: call.result as bigint });
  });
  const native = tokens.find((t) => t.address === null);
  if (native && eth > 0n) out.push({ network, token: native, amount: eth });
  return out;
}

/** The Aurora entry for a supported token, matched the same way everywhere. */
export function listedToken(network: OwnWalletNetwork, token: OwnWalletToken, tokens: readonly IntentsToken[]): IntentsToken | undefined {
  if (token.address === null) {
    // Native ETH carries no ERC-20 contract in Aurora's list.
    return tokens.find((t) => t.blockchain === network && t.symbol === "ETH" && !t.contractAddress?.startsWith("0x"));
  }
  const contract = token.address.toLowerCase();
  return tokens.find((t) => t.blockchain === network && t.contractAddress?.toLowerCase() === contract);
}

/** What can leave the wallet: ETH keeps the gas reserve back. */
export function spendableAmount(balance: OwnWalletBalance, ethGasReserve: bigint = ETH_GAS_RESERVE): bigint {
  const spendable = balance.token.address === null ? balance.amount - ethGasReserve : balance.amount;
  return spendable > 0n ? spendable : 0n;
}

/** For display: at most `maxFraction` decimals, rounded down, no trailing zeros. */
export function formatTokenAmount(amount: bigint, decimals: number, maxFraction = 6): string {
  const [whole, fraction = ""] = formatUnits(amount, decimals).split(".");
  const cut = fraction.slice(0, maxFraction).replace(/0+$/, "");
  return cut ? `${whole}.${cut}` : whole;
}

export function classifyBalance(
  balance: OwnWalletBalance,
  tokens: readonly IntentsToken[],
  ethGasReserve: bigint,
  sponsorship: Sponsorship,
): BalanceStatus {
  const { token } = balance;
  const listed = listedToken(balance.network, token, tokens);
  const spendable = token.address === null ? balance.amount - ethGasReserve : balance.amount;
  if (spendable <= 0n) return { kind: "dust" };
  // Stablecoins are worth $1 even when Aurora does not list them, so small ones are still dust.
  const price = listed?.price ?? (token.address === null ? undefined : 1);
  if (price !== undefined && Number(formatUnits(spendable, token.decimals)) * price < MIN_CONVERT_USD) return { kind: "dust" };
  if (!listed || !canPayGas(balance.network, token, sponsorship)) return { kind: "review" };
  return { kind: "convertible", assetId: listed.assetId, priceUsd: listed.price };
}
