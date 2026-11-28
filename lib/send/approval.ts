import type { ExecuteBase, OrdersClient } from "@p2pdotme/sdk/orders";
import type { CurrencyCode as SdkCurrencyCode } from "@p2pdotme/sdk/country";
import type { Address, WalletClient } from "viem";
import { USDC_DECIMALS } from "@/lib/usdc";
import { p2pProfile } from "./p2p-profile";

const USDC_UNIT = 10 ** USDC_DECIMALS;

/**
 * How much USDC to approve the diamond for: up to the user's sell limit, so
 * the next orders under it skip the approval (one transaction and one
 * confirmation fewer), never less than the order itself. The allowance goes
 * to p2p.me's contract, not to Ruma, and the user can revoke it; the limit
 * caps what that contract could ever pull. Falls back to the exact amount when
 * the limit is unknown.
 */
export function approvalAmount(orderAmount: bigint, sellLimitUsdc: number | null): bigint {
  if (sellLimitUsdc === null || !Number.isFinite(sellLimitUsdc) || sellLimitUsdc <= 0) return orderAmount;
  const limit = BigInt(Math.floor(sellLimitUsdc * USDC_UNIT));
  return limit > orderAmount ? limit : orderAmount;
}

export interface EnsureAllowanceParams {
  orders: OrdersClient;
  walletClient: WalletClient;
  userAddress: Address;
  currency: SdkCurrencyCode;
  /** 6-decimal bigint — the USDC the order will pull. */
  usdcAmount: bigint;
}

/** The SDK bundles its own viem; same seam as the order-execution modules. */
const toSdkWalletClient = (client: WalletClient) => client as unknown as ExecuteBase["walletClient"];

/** Approves the diamond (see `approvalAmount`) only when the current allowance cannot cover `usdcAmount`. */
export async function ensureUsdcAllowance(
  { orders, walletClient, userAddress, currency, usdcAmount }: EnsureAllowanceParams,
  deps: { profile: Pick<typeof p2pProfile, "getUsdcAllowance" | "getTxLimits"> } = { profile: p2pProfile },
): Promise<void> {
  const allowance = await deps.profile.getUsdcAllowance({ owner: userAddress });
  if (allowance.isErr()) throw allowance.error;
  if (allowance.value >= usdcAmount) return;

  const limits = await deps.profile.getTxLimits({ address: userAddress, currency });
  const amount = approvalAmount(usdcAmount, limits.isOk() ? limits.value.sellLimit : null);

  const approved = await orders.approveUsdc.execute({ amount, walletClient: toSdkWalletClient(walletClient), waitForReceipt: true });
  if (approved.isErr()) throw approved.error;
}
