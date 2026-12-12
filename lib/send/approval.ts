import type { ExecuteBase, FeeConfig, OrdersClient } from "@p2pdotme/sdk/orders";
import type { CurrencyCode as SdkCurrencyCode } from "@p2pdotme/sdk/country";
import { erc20Abi, type Address, type WalletClient } from "viem";
import { USDC_ADDRESS_BASE, USDC_DECIMALS } from "@/lib/usdc";
import { baseClient } from "@/lib/viem";
import { p2pProfile } from "./p2p-profile";

const USDC_UNIT = 10 ** USDC_DECIMALS;

/** Room for the gas of placing and approving, paid in USDC once the free operations are used. */
export const ORDER_GAS_RESERVE = 20_000n;

export class NotEnoughUsdcForFee extends Error {
  constructor(readonly needed: bigint) {
    super("Not enough USDC for the order and Ruma's fee");
    this.name = "NotEnoughUsdcForFee";
  }
}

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

/** The order types that pull USDC from the user, by the diamond's numeric code. */
export type PullOrderType = 1 | 2;

/**
 * What the diamond will pull for a SELL (1) or PAY (2) order of `usdcAmount`:
 * the amount itself plus, for an order at or below the currency's
 * `smallOrderThreshold`, the small-order fixed fee (0.05 USDC in ARS). The
 * pull happens in `setSellOrderUpiWithFiat`, which cancels the order instead
 * of reverting when the allowance falls short.
 */
export function expectedPull(usdcAmount: bigint, orderType: PullOrderType, fees: FeeConfig | null): bigint {
  if (!fees || usdcAmount > fees.smallOrderThreshold) return usdcAmount;
  return usdcAmount + (orderType === 1 ? fees.smallOrderFixedFeeSell : fees.smallOrderFixedFeePay);
}

/**
 * Approves (if needed) what a not-yet-placed order will pull, fee included.
 * When the fee config cannot be read it falls back to the bare amount;
 * `ensureAllowanceForPlacedOrder` tops it up before the pull.
 * With Ruma's fee (USDC units), first refuses an order the balance could not
 * see through to its payout: pull, fee and gas, so no accepted order strands.
 */
export async function ensureAllowanceBeforePlacing(
  params: EnsureAllowanceParams & { orderType: PullOrderType; rumaFee?: bigint },
  deps: { profile: Pick<typeof p2pProfile, "getUsdcAllowance" | "getTxLimits">; balanceOf?: (owner: Address) => Promise<bigint> } = {
    profile: p2pProfile,
  },
): Promise<void> {
  const fees = await params.orders.getFeeConfig({ currency: params.currency });
  const usdcAmount = expectedPull(params.usdcAmount, params.orderType, fees.isOk() ? fees.value : null);
  if (params.rumaFee && params.rumaFee > 0n) {
    const needed = usdcAmount + params.rumaFee + ORDER_GAS_RESERVE;
    const balanceOf = deps.balanceOf ?? usdcBalanceOf;
    if ((await balanceOf(params.userAddress)) < needed) throw new NotEnoughUsdcForFee(needed);
  }
  await ensureUsdcAllowance({ ...params, usdcAmount }, deps);
}

function usdcBalanceOf(owner: Address): Promise<bigint> {
  return baseClient.readContract({ address: USDC_ADDRESS_BASE, abi: erc20Abi, functionName: "balanceOf", args: [owner] });
}

/**
 * Reads the placed order on-chain and makes sure the diamond can pull its
 * `actualUsdcAmount` (amount + small-order fee) — the exact figure
 * `setSellOrderUpiWithFiat` takes. Call it right before that call.
 */
export async function ensureAllowanceForPlacedOrder(
  { orders, walletClient, orderId }: { orders: OrdersClient; walletClient: WalletClient; orderId: bigint },
  deps: { profile: Pick<typeof p2pProfile, "getUsdcAllowance" | "getTxLimits"> } = { profile: p2pProfile },
): Promise<{ user: Address; actualUsdcAmount: bigint }> {
  const order = await orders.getOrder({ orderId });
  if (order.isErr()) throw order.error;
  const { user, currency, actualUsdcAmount } = order.value;
  if (actualUsdcAmount <= 0n) throw new Error(`Order ${orderId} has no USDC amount to approve`);
  await ensureUsdcAllowance(
    { orders, walletClient, userAddress: user, currency: currency as SdkCurrencyCode, usdcAmount: actualUsdcAmount },
    deps,
  );
  return { user, actualUsdcAmount };
}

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
