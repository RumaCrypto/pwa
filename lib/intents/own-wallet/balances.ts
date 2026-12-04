import { erc20Abi, formatEther, formatUnits, parseEther } from "viem";
import type { Address, PublicClient } from "viem";
import { LOCALES, type Language } from "@/lib/i18n/languages";
import type { IntentsToken } from "../networks";
import { OWN_WALLET_NETWORKS, OWN_WALLET_TOKENS, type OwnWalletNetwork, type OwnWalletToken } from "./config";

/** Floor for sponsored conversions (anti-abuse) and for offering a return: under it the gas eats it. */
export const MIN_CONVERT_USD = 1;

/** Convert only when the network cost is at most this share of the value. */
export const MAX_GAS_SHARE = 0.1;

/**
 * Gas of one conversion paid with Pimlico's ERC-20 paymaster (approve + transfer), as the
 * sum of limits of Pimlico's estimate (2026-12-03); on the L2s preVerificationGas carries the L1 data fee.
 * eth 236-260k, arb 258-261k, op 251-271k: rounded up, the L2s more for L1 fee swings.
 */
export const CONVERSION_GAS_UNITS: Record<OwnWalletNetwork, bigint> = { eth: 250_000n, arb: 300_000n, op: 350_000n };

/** Used when a network's gas price was never read: well above usual, so the minimum errs high. */
export const FALLBACK_GAS_PRICE: Record<OwnWalletNetwork, bigint> = {
  eth: 5_000_000_000n, // 5 gwei
  arb: 100_000_000n, // 0.1 gwei
  op: 10_000_000n, // 0.01 gwei
};

/** ETH kept back for gas when converting or returning ETH itself. */
export function ethGasReserve(network: OwnWalletNetwork): bigint {
  return network === "eth" ? parseEther("0.002") : parseEther("0.0002");
}

/** Room for Aurora's and the solvers' fees, on top of slippage, before a quote is refused (see conversionFloor). */
export const CONVERSION_FEE_MARGIN_BPS = 500n;

/**
 * Aurora's fixed fee per conversion, rounded up: dry quotes arb/op USDC → Base USDC
 * (2026-12-04) charged ~USD 0.0024 plus ~0.025% of the amount.
 */
export const AURORA_FEE_USD = 0.003;

/**
 * The smallest value offered for conversion: network cost plus Aurora's fee at most 10% of it,
 * and enough that the fee fits the floor's margin (USD 1 at least when sponsored); Infinity when unknown.
 */
export function minConvertUsd(gasCostUsd: number | null, sponsored = false): number {
  if (gasCostUsd === null) return Infinity;
  const margin = Number(CONVERSION_FEE_MARGIN_BPS) / 10_000;
  const min = Math.max((gasCostUsd + AURORA_FEE_USD) / MAX_GAS_SHARE, AURORA_FEE_USD / margin);
  return sponsored ? Math.max(MIN_CONVERT_USD, min) : min;
}

/** Every network's gas price; a failed read keeps `last` (then the fallback, in estimateConversionGasUsd). */
export async function readGasPrices(read: (network: OwnWalletNetwork) => Promise<bigint>, last: GasPrices): Promise<GasPrices> {
  const prices = await Promise.all(
    OWN_WALLET_NETWORKS.map((network) =>
      read(network).catch((err) => {
        console.error(`Failed to read the ${network} gas price`, err);
        return null;
      }),
    ),
  );
  return Object.fromEntries(OWN_WALLET_NETWORKS.map((network, i) => [network, prices[i] ?? last[network] ?? null]));
}

/** One conversion's network cost in USD; a missing gas price uses the fallback. Null only without an ETH price. */
export function estimateConversionGasUsd(
  network: OwnWalletNetwork,
  deps: { gasPrice: bigint | null | undefined; tokens: readonly IntentsToken[] },
): number | null {
  const native = OWN_WALLET_TOKENS[network].find((t) => t.address === null)!;
  // ETH is ETH: Ethereum's price stands in if this network's is missing.
  const price = listedToken(network, native, deps.tokens)?.price ?? listedToken("eth", OWN_WALLET_TOKENS.eth.find((t) => t.address === null)!, deps.tokens)?.price;
  if (!price || !Number.isFinite(price)) return null;
  const gasPrice = deps.gasPrice ?? FALLBACK_GAS_PRICE[network];
  return Number(formatEther(gasPrice * CONVERSION_GAS_UNITS[network])) * price;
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
  /** Under the network's minimum; minUsd null when the cost is unknown. Returned only from USD 1 (`canReturn`). */
  | { kind: "below_min"; minUsd: number | null; canReturn: boolean }
  /** ETH under its gas reserve, or a tiny balance we could not convert anyway: shown, nothing offered. */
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

/** A balance of `network` already convertible (not one of our leftovers), to offer instead of "waiting". */
export function heldConvertible(
  balances: readonly OwnWalletBalance[],
  network: OwnWalletNetwork,
  classify: (balance: OwnWalletBalance) => BalanceStatus,
  isLeftover: (balance: OwnWalletBalance) => boolean,
): { balance: OwnWalletBalance; status: Extract<BalanceStatus, { kind: "convertible" }> } | null {
  for (const balance of balances) {
    if (balance.network !== network || isLeftover(balance)) continue;
    const status = classify(balance);
    if (status.kind === "convertible") return { balance, status };
  }
  return null;
}

/** What auto mode may convert: convertible today, and not what our own send left or one already under way. */
export function autoConvertCandidates(
  balances: readonly OwnWalletBalance[],
  classify: (balance: OwnWalletBalance) => BalanceStatus,
  skip: (balance: OwnWalletBalance) => boolean,
): { balance: OwnWalletBalance; status: Extract<BalanceStatus, { kind: "convertible" }> }[] {
  const out: { balance: OwnWalletBalance; status: Extract<BalanceStatus, { kind: "convertible" }> }[] = [];
  for (const balance of balances) {
    if (skip(balance)) continue;
    const status = classify(balance);
    if (status.kind === "convertible") out.push({ balance, status });
  }
  return out;
}

/** Returning is offered only from USD 1: under it the gas would eat it. */
export function canReturnBelowMin(status: BalanceStatus): boolean {
  return status.kind === "below_min" && status.canReturn;
}

/** What the user sees: the whole balance when below the minimum (even ETH under its reserve), else what can leave. */
export function shownAmount(balance: OwnWalletBalance, status: BalanceStatus): bigint {
  return isBelowMin(status) ? balance.amount : spendableAmount(balance);
}

/** Gas price read per network with the balances; null when never read. */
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

/**
 * For display: at most 6 decimals, rounded down. Without `language`, plain ("0.2", for logs and errors);
 * with it, the locale's separators and at least 2 decimals (es: "0,20").
 */
export function formatTokenAmount(amount: bigint, decimals: number, language?: Language): string {
  const [whole, fraction = ""] = formatUnits(amount, decimals).split(".");
  const cut = fraction.slice(0, 6).replace(/0+$/, "");
  if (!language) return cut ? `${whole}.${cut}` : whole;
  const format = new Intl.NumberFormat(LOCALES[language], { useGrouping: true });
  const separator = format.formatToParts(1.1).find((part) => part.type === "decimal")?.value ?? ".";
  return `${format.format(BigInt(whole))}${separator}${cut.padEnd(2, "0")}`;
}

/** A USD minimum for display, rounded up to the cent, in the locale (es: "0,50"). */
export function formatMinUsd(minUsd: number, language: Language): string {
  return new Intl.NumberFormat(LOCALES[language], { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.ceil(minUsd * 100 - 1e-9) / 100);
}

/** `gasCostUsd`: one conversion's network cost (see estimateConversionGasUsd); null never offers to convert. */
export function classifyBalance(
  balance: OwnWalletBalance,
  tokens: readonly IntentsToken[],
  reserve: bigint,
  sponsorship: Sponsorship,
  gasCostUsd: number | null,
): BalanceStatus {
  const { token } = balance;
  const listed = listedToken(balance.network, token, tokens);
  const sponsored = token.address !== null && !token.gasToken;
  const min = minConvertUsd(gasCostUsd, sponsored);
  const minUsd = Number.isFinite(min) ? min : null;
  const spendable = token.address === null ? balance.amount - reserve : balance.amount;
  if (spendable <= 0n) return { kind: "dust", minUsd };
  // Stablecoins are worth $1 even when Aurora does not list them.
  const price = listed?.price ?? (token.address === null ? undefined : 1);
  const valueUsd = price === undefined ? undefined : Number(formatUnits(spendable, token.decimals)) * price;
  if (!listed || !canPayGas(balance.network, token, sponsorship)) {
    // Too small to return either: shown, but never "Por revisar".
    return valueUsd !== undefined && valueUsd < MIN_CONVERT_USD ? { kind: "dust", minUsd } : { kind: "review" };
  }
  if (valueUsd! < min) return { kind: "below_min", minUsd, canReturn: valueUsd! >= MIN_CONVERT_USD };
  return { kind: "convertible", assetId: listed.assetId, priceUsd: listed.price };
}

/** classifyBalance with the network's reserve and today's cost there. */
export function classifyOwnBalance(
  balance: OwnWalletBalance,
  tokens: readonly IntentsToken[],
  sponsorship: Sponsorship,
  gasPrices: GasPrices,
): BalanceStatus {
  const gasCostUsd = estimateConversionGasUsd(balance.network, { gasPrice: gasPrices[balance.network], tokens });
  return classifyBalance(balance, tokens, ethGasReserve(balance.network), sponsorship, gasCostUsd);
}
