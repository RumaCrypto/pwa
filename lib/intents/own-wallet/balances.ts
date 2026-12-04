import { erc20Abi, formatEther, formatUnits, parseEther } from "viem";
import type { Address, PublicClient } from "viem";
import type { IntentsToken } from "../networks";
import { OWN_WALLET_TOKENS, type OwnWalletNetwork, type OwnWalletToken } from "./config";

/** Below this the network cost eats the deposit. */
export const MIN_CONVERT_USD = 1;

/** Ethereum: convert only when the network cost is at most this share of the value. */
export const MAX_GAS_SHARE = 0.1;

/**
 * Gas of one Ethereum conversion paid with Pimlico's ERC-20 paymaster (approve + transfer).
 * Pimlico's estimate on mainnet, 2026-12-03: 236k (USDC) and 258k (USDT), sum of limits.
 */
export const ETH_CONVERSION_GAS_UNITS = 250_000n;

/** ETH kept back for gas when converting or returning ETH itself. */
export function ethGasReserve(network: OwnWalletNetwork): bigint {
  return network === "eth" ? parseEther("0.002") : parseEther("0.0002");
}

/** The smallest value offered for conversion; Infinity on Ethereum when the cost is unknown. */
export function minConvertUsd(network: OwnWalletNetwork, gasCostUsd: number | null): number {
  if (network !== "eth") return MIN_CONVERT_USD;
  if (gasCostUsd === null) return Infinity;
  return Math.max(MIN_CONVERT_USD, gasCostUsd / MAX_GAS_SHARE);
}

/** One conversion's network cost in USD at `gasPrice`, priced with Aurora's ETH; null when either is missing. */
export function estimateConversionGasUsd(
  network: OwnWalletNetwork,
  deps: { gasPrice: bigint | null | undefined; tokens: readonly IntentsToken[] },
): number | null {
  if (deps.gasPrice == null) return null;
  const native = OWN_WALLET_TOKENS[network].find((t) => t.address === null);
  const price = native ? listedToken(network, native, deps.tokens)?.price : undefined;
  if (!price || !Number.isFinite(price)) return null;
  return Number(formatEther(deps.gasPrice * ETH_CONVERSION_GAS_UNITS)) * price;
}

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

export type BalanceStatus =
  | { kind: "convertible"; assetId: string; priceUsd: number }
  | { kind: "review" }
  /** Over USD 1 but under the network's minimum; minUsd null when the cost could not be estimated. Can be returned. */
  | { kind: "below_min"; minUsd: number | null }
  /** Under USD 1 (or ETH under its gas reserve): still shown, but neither converted nor returned. */
  | { kind: "dust"; minUsd: number | null };

/** Shown as "below the minimum": arrived, but not offered for conversion. */
export function isBelowMin(status: BalanceStatus): status is Extract<BalanceStatus, { kind: "below_min" | "dust" }> {
  return status.kind === "below_min" || status.kind === "dust";
}

/** How a balance is listed (banner, history): every status has a row; below the minimum only informs. */
export function balanceRow(status: BalanceStatus): "convert" | "review" | "below_min" {
  if (status.kind === "convertible") return "convert";
  return status.kind === "review" ? "review" : "below_min";
}

/** A balance of `network` already under the minimum (not one of our leftovers), to show instead of "waiting". */
export function heldBelowMin(
  balances: readonly OwnWalletBalance[],
  network: OwnWalletNetwork,
  classify: (balance: OwnWalletBalance) => BalanceStatus,
  isLeftover: (balance: OwnWalletBalance) => boolean,
): { balance: OwnWalletBalance; status: Extract<BalanceStatus, { kind: "below_min" | "dust" }> } | null {
  for (const balance of balances) {
    if (balance.network !== network || isLeftover(balance)) continue;
    const status = classify(balance);
    if (isBelowMin(status)) return { balance, status };
  }
  return null;
}

/** Returning is offered only from USD 1: under it the gas would eat it. */
export function canReturnBelowMin(status: BalanceStatus): boolean {
  return status.kind === "below_min";
}

/** What the user sees: the whole balance when below the minimum (even ETH under its reserve), else what can leave. */
export function shownAmount(balance: OwnWalletBalance, status: BalanceStatus): bigint {
  return isBelowMin(status) ? balance.amount : spendableAmount(balance);
}

/** Gas price read per network with the balances (Ethereum only). */
export type GasPrices = Partial<Record<OwnWalletNetwork, bigint | null>>;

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
export function spendableAmount(balance: OwnWalletBalance, reserve: bigint = ethGasReserve(balance.network)): bigint {
  const spendable = balance.token.address === null ? balance.amount - reserve : balance.amount;
  return spendable > 0n ? spendable : 0n;
}

/** For display: at most `maxFraction` decimals, rounded down, no trailing zeros. */
export function formatTokenAmount(amount: bigint, decimals: number, maxFraction = 6): string {
  const [whole, fraction = ""] = formatUnits(amount, decimals).split(".");
  const cut = fraction.slice(0, maxFraction).replace(/0+$/, "");
  return cut ? `${whole}.${cut}` : whole;
}

/** `gasCostUsd` only matters on Ethereum: see minConvertUsd. */
export function classifyBalance(
  balance: OwnWalletBalance,
  tokens: readonly IntentsToken[],
  reserve: bigint,
  sponsorship: Sponsorship,
  gasCostUsd: number | null = null,
): BalanceStatus {
  const { token } = balance;
  const listed = listedToken(balance.network, token, tokens);
  const min = minConvertUsd(balance.network, gasCostUsd);
  const minUsd = Number.isFinite(min) ? min : null;
  const spendable = token.address === null ? balance.amount - reserve : balance.amount;
  if (spendable <= 0n) return { kind: "dust", minUsd };
  // Stablecoins are worth $1 even when Aurora does not list them, so small ones are still dust.
  const price = listed?.price ?? (token.address === null ? undefined : 1);
  const valueUsd = price === undefined ? undefined : Number(formatUnits(spendable, token.decimals)) * price;
  if (valueUsd !== undefined && valueUsd < MIN_CONVERT_USD) return { kind: "dust", minUsd };
  if (!listed || !canPayGas(balance.network, token, sponsorship)) return { kind: "review" };
  if (valueUsd! < min) return { kind: "below_min", minUsd };
  return { kind: "convertible", assetId: listed.assetId, priceUsd: listed.price };
}

/** classifyBalance with the network's reserve and today's Ethereum cost. */
export function classifyOwnBalance(
  balance: OwnWalletBalance,
  tokens: readonly IntentsToken[],
  sponsorship: Sponsorship,
  gasPrices: GasPrices,
): BalanceStatus {
  const gasCostUsd = estimateConversionGasUsd(balance.network, { gasPrice: gasPrices[balance.network], tokens });
  return classifyBalance(balance, tokens, ethGasReserve(balance.network), sponsorship, gasCostUsd);
}
