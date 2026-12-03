import type { ExecuteBase, OrdersClient } from "@p2pdotme/sdk/orders";
import type { CurrencyCode as SdkCurrencyCode } from "@p2pdotme/sdk/country";
import { isAddress, type Address, type WalletClient } from "viem";
import { base } from "viem/chains";

import { USDC_ADDRESS_BASE, erc20TransferAbi } from "@/lib/usdc";
import { ensureAllowanceBeforePlacing, ensureAllowanceForPlacedOrder } from "./approval";

/** Numeric order-type codes the diamond contract expects. Sell is the only one this app places. */
const SELL_ORDER_TYPE = 1 as const;

/**
 * The SDK bundles its own pinned `viem` (2.47.6); pwa depends on a newer
 * `viem` (^2.56.3) directly. pnpm keeps the two separate, so their
 * `WalletClient` types are structurally identical but nominally distinct to
 * TypeScript. The runtime shape is the same — cast at this one seam rather
 * than pinning pwa's viem down to match the SDK's.
 */
function toSdkWalletClient(client: WalletClient): ExecuteBase["walletClient"] {
  return client as unknown as ExecuteBase["walletClient"];
}

export interface PlaceSellOrderParams {
  orders: OrdersClient;
  walletClient: WalletClient;
  userAddress: Address;
  currency: SdkCurrencyCode;
  /** 6-decimal bigint — the USDC actually sold, mirroring `quote.send`. */
  usdcAmount: bigint;
  /** 6-decimal bigint — the fiat promised, mirroring `quote.receive`. */
  fiatAmount: bigint;
}

export interface PlaceSellOrderResult {
  orderId: bigint;
  txHash: `0x${string}`;
}

/**
 * Approves the diamond if the current allowance cannot cover the order plus
 * its small-order fee (up to the user's sell limit, see
 * `ensureAllowanceBeforePlacing`), then places the sell order. `recipientAddr` is the user's own
 * address — the contact's actual payout details aren't known on-chain yet;
 * they're attached later via `submitPayoutAddress` once a merchant accepts.
 */
export async function placeSellOrder({
  orders,
  walletClient,
  userAddress,
  currency,
  usdcAmount,
  fiatAmount,
}: PlaceSellOrderParams): Promise<PlaceSellOrderResult> {
  await ensureAllowanceBeforePlacing({ orders, walletClient, userAddress, currency, usdcAmount, orderType: SELL_ORDER_TYPE });

  const placeResult = await orders.placeOrder.execute({
    orderType: SELL_ORDER_TYPE,
    currency,
    user: userAddress,
    amount: usdcAmount,
    fiatAmount,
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

export interface SubmitPayoutAddressParams {
  orders: OrdersClient;
  walletClient: WalletClient;
  orderId: bigint;
  /** The accepted merchant's public key, from `Order.pubkey`. */
  merchantPublicKey: string;
  /** The contact's payout reference (Pix key, Nequi phone, bank account, ...). */
  paymentAddress: string;
}

/**
 * Publishes the contact's payout reference on the order, so the merchant
 * knows where to send the fiat. This is the call that pulls the USDC —
 * `actualUsdcAmount`, which includes the small-order fee — and the diamond
 * cancels the order instead of reverting when the allowance falls short, so
 * the allowance is checked against the on-chain order first. The order is
 * kept at its placed fiat amount (`updatedFiatAmount: 0n`): a non-zero value
 * would make the diamond re-derive the pull. The SDK encrypts it for the accepted
 * merchant internally. The signing identity is resolved (and, on first use,
 * created) internally from the `relayIdentityStore` the orders client was
 * configured with.
 */
export async function submitPayoutAddress({
  orders,
  walletClient,
  orderId,
  merchantPublicKey,
  paymentAddress,
}: SubmitPayoutAddressParams): Promise<void> {
  await ensureAllowanceForPlacedOrder({ orders, walletClient, orderId });

  const setUpiResult = await orders.setSellOrderUpiWithFiat.execute({
    orderId,
    paymentAddress,
    merchantPublicKey,
    updatedFiatAmount: 0n,
    walletClient: toSdkWalletClient(walletClient),
    waitForReceipt: true,
  });
  if (setUpiResult.isErr()) throw setUpiResult.error;
}

export interface SendUsdcTransferParams {
  walletClient: WalletClient;
  userAddress: Address;
  /** The "Has Ruma" contact's own wallet — their `Payout.reference`. */
  to: Address;
  /** 6-decimal bigint — the USDC actually sent. */
  usdcAmount: bigint;
}

/**
 * Submits a USDC transfer straight to a Ruma contact's wallet on Base and
 * returns its hash as soon as the network has accepted it — without waiting
 * for a block. Both sides already hold USDC, so unlike `placeSellOrder`
 * there's no fiat leg and no merchant; confirmation is `confirmUsdcTransfer`.
 */
export async function sendUsdcTransfer({
  walletClient,
  userAddress,
  to,
  usdcAmount,
}: SendUsdcTransferParams): Promise<`0x${string}`> {
  if (!isAddress(to)) throw new Error("This contact's Ruma address looks invalid.");

  return walletClient.writeContract({
    address: USDC_ADDRESS_BASE,
    abi: erc20TransferAbi,
    functionName: "transfer",
    args: [to, usdcAmount],
    account: userAddress,
    chain: base,
  });
}

/** The slice of a transaction receipt `confirmUsdcTransfer` reads. */
interface TransferReceipt {
  status: "success" | "reverted";
  gasUsed: bigint;
  effectiveGasPrice: bigint;
}

/**
 * Waits for a submitted transfer to be mined. `waitForReceipt` is normally
 * `baseClient.waitForTransactionReceipt`, taken as a bare function rather than
 * a `PublicClient` — pnpm resolves more than one copy of viem across the
 * workspace (see `toSdkWalletClient` above for the same issue with
 * `WalletClient`). Resolves to the fee paid in wei; throws if it reverted.
 */
export async function confirmUsdcTransfer(
  hash: `0x${string}`,
  waitForReceipt: (params: { hash: `0x${string}` }) => Promise<TransferReceipt>
): Promise<{ feeWei: bigint }> {
  const receipt = await waitForReceipt({ hash });
  if (receipt.status !== "success") throw new Error("The transfer was rejected by the network.");
  return { feeWei: receipt.gasUsed * receipt.effectiveGasPrice };
}
