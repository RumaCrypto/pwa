import type { ExecuteBase, OrdersClient } from "@p2pdotme/sdk/orders";
import type { CurrencyCode as SdkCurrencyCode } from "@p2pdotme/sdk/country";
import { erc20Abi, type Address, type WalletClient } from "viem";

import type { SendBatch } from "@/lib/gas/pimlico/sender";
import { ensureAllowanceBeforePlacing, ensureAllowanceForPlacedOrder, NotEnoughUsdcForFee } from "@/lib/send/approval";
import { USDC_ADDRESS_BASE } from "@/lib/usdc";
import { baseClient } from "@/lib/viem";

/** Numeric order-type code the diamond contract expects for a QR-pay order. */
const PAY_ORDER_TYPE = 2 as const;

/**
 * Same seam as `lib/send/order-execution.ts`: the SDK bundles its own pinned
 * `viem`, structurally identical to pwa's but nominally distinct to TypeScript.
 */
function toSdkWalletClient(client: WalletClient): ExecuteBase["walletClient"] {
  return client as unknown as ExecuteBase["walletClient"];
}

export interface PlacePayOrderParams {
  orders: OrdersClient;
  walletClient: WalletClient;
  userAddress: Address;
  currency: SdkCurrencyCode;
  /** 6-decimal bigint — the USDC debited, mirroring `quote.usdc`. */
  usdcAmount: bigint;
  /** 6-decimal bigint — the local fiat the QR is asking for, mirroring `quote.local`. */
  fiatAmount: bigint;
  /** 6-decimal bigint — the least fiat this may pay out (see `fiatLimit`); the contract rejects the order past it. */
  fiatAmountLimit: bigint;
  /** Ruma's fee in USDC units, charged on completion; checked against the balance before placing. */
  rumaFee?: bigint;
}

export interface PlacePayOrderResult {
  orderId: bigint;
  txHash: `0x${string}`;
}

/**
 * Approves the diamond if the current allowance cannot cover the order plus
 * its small-order fee (up to the user's sell limit, see
 * `ensureAllowanceBeforePlacing`), then places the PAY order. The merchant's payment address (parsed
 * from the scanned QR) isn't known on-chain yet — it's attached later via
 * `setSellOrderUpiWithFiat` once a merchant accepts, exactly like a SELL order's
 * payout address. `recipientAddr` is the user's own address for the same
 * reason `placeSellOrder` uses it: the real destination isn't an on-chain
 * account at all, it's whatever the QR encodes.
 */
export async function placePayOrder({
  orders,
  walletClient,
  userAddress,
  currency,
  usdcAmount,
  fiatAmount,
  fiatAmountLimit,
  rumaFee,
}: PlacePayOrderParams): Promise<PlacePayOrderResult> {
  await ensureAllowanceBeforePlacing({ orders, walletClient, userAddress, currency, usdcAmount, orderType: PAY_ORDER_TYPE, rumaFee });

  const placeResult = await orders.placeOrder.execute({
    orderType: PAY_ORDER_TYPE,
    currency,
    user: userAddress,
    amount: usdcAmount,
    fiatAmount,
    fiatAmountLimit,
    recipientAddr: userAddress,
    walletClient: toSdkWalletClient(walletClient),
    waitForReceipt: true,
  });
  if (placeResult.isErr()) throw placeResult.error;

  const orderId = placeResult.value.meta?.orderId;
  if (orderId === undefined) {
    throw new Error("Order was placed but its id could not be read from the transaction receipt");
  }
  return { orderId, txHash: placeResult.value.hash };
}

export interface SubmitScannedPayoutParams {
  orders: OrdersClient;
  walletClient: WalletClient;
  orderId: bigint;
  /** The accepted merchant's public key, from `Order.pubkey`. */
  merchantPublicKey: string;
  /** Parsed from the business' QR. */
  paymentAddress: string;
  /** Ruma's fee in USDC units: only checked against the balance here, charged on completion. */
  rumaFee?: bigint;
  /** The wallet client's `sendBatch`, which Ruma sponsors; without it the wallet sends. */
  sendBatch?: SendBatch | null;
}

export interface SubmitScannedPayoutDeps {
  ensureAllowance: typeof ensureAllowanceForPlacedOrder;
  balanceOf(owner: Address): Promise<bigint>;
}

const defaultDeps: SubmitScannedPayoutDeps = {
  ensureAllowance: ensureAllowanceForPlacedOrder,
  balanceOf: (owner) => baseClient.readContract({ address: USDC_ADDRESS_BASE, abi: erc20Abi, functionName: "balanceOf", args: [owner] }),
};

/**
 * Sends the scanned QR's payment address to the accepted merchant, which
 * pulls the order's USDC. Never charges Ruma's fee: the order can still be
 * cancelled after this.
 */
export async function submitScannedPayout(
  { orders, walletClient, orderId, merchantPublicKey, paymentAddress, rumaFee = 0n, sendBatch }: SubmitScannedPayoutParams,
  deps: SubmitScannedPayoutDeps = defaultDeps,
): Promise<void> {
  const { user, actualUsdcAmount } = await deps.ensureAllowance({ orders, walletClient, orderId });
  if (rumaFee > 0n) {
    const needed = actualUsdcAmount + rumaFee;
    if ((await deps.balanceOf(user)) < needed) throw new NotEnoughUsdcForFee(needed);
  }

  const payout = { orderId, paymentAddress, merchantPublicKey, updatedFiatAmount: 0n };
  if (!sendBatch) {
    const sent = await orders.setSellOrderUpiWithFiat.execute({ ...payout, walletClient: toSdkWalletClient(walletClient), waitForReceipt: true });
    if (sent.isErr()) throw sent.error;
    return;
  }
  const prepared = await orders.setSellOrderUpiWithFiat.prepare(payout);
  if (prepared.isErr()) throw prepared.error;
  const { to, value, data } = prepared.value;
  await sendBatch([{ to, value, data }]);
}
