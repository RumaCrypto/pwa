import type { ExecuteBase, OrdersClient } from "@p2pdotme/sdk/orders";
import type { CurrencyCode as SdkCurrencyCode } from "@p2pdotme/sdk/country";
import { encodeFunctionData, erc20Abi, isAddress, type Address, type WalletClient } from "viem";
import { base } from "viem/chains";

import type { SendBatch } from "@/lib/gas/pimlico/sender";
import { USDC_ADDRESS_BASE, erc20TransferAbi } from "@/lib/usdc";
import { baseClient } from "@/lib/viem";
import { ensureAllowanceBeforePlacing, ensureAllowanceForPlacedOrder, NotEnoughUsdcForFee } from "./approval";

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
  /** 6-decimal bigint — the least fiat this may pay out (see `fiatLimit`); the contract rejects the order past it. */
  fiatAmountLimit: bigint;
  /** Ruma's fee in USDC units, charged at payout; checked against the balance before placing. */
  rumaFee?: bigint;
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
  fiatAmountLimit,
  rumaFee,
}: PlaceSellOrderParams): Promise<PlaceSellOrderResult> {
  await ensureAllowanceBeforePlacing({ orders, walletClient, userAddress, currency, usdcAmount, orderType: SELL_ORDER_TYPE, rumaFee });

  const placeResult = await orders.placeOrder.execute({
    orderType: SELL_ORDER_TYPE,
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

export interface SubmitPayoutAddressParams {
  orders: OrdersClient;
  walletClient: WalletClient;
  orderId: bigint;
  /** The accepted merchant's public key, from `Order.pubkey`. */
  merchantPublicKey: string;
  /** The contact's payout reference (Pix key, Nequi phone, bank account, ...). */
  paymentAddress: string;
  /** Ruma's fee, in USDC units, and where it goes; null or 0 sends the payout details alone. */
  fee?: { amount: bigint; treasury: Address } | null;
  /** Needed with a fee: sends it and the payout details as one operation. */
  sendBatch?: SendBatch | null;
}

/** The wallet cannot cover the order's pull plus Ruma's fee; nothing was signed. */
export { NotEnoughUsdcForFee };

export interface SubmitPayoutAddressDeps {
  ensureAllowance: typeof ensureAllowanceForPlacedOrder;
  balanceOf(owner: Address): Promise<bigint>;
}

const defaultDeps: SubmitPayoutAddressDeps = {
  ensureAllowance: ensureAllowanceForPlacedOrder,
  balanceOf: (owner) => baseClient.readContract({ address: USDC_ADDRESS_BASE, abi: erc20Abi, functionName: "balanceOf", args: [owner] }),
};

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
 *
 * With a fee, Ruma's USDC transfer to the treasury goes in the same
 * operation, so it is charged only if the payout details land. The balance
 * must cover the pull and the fee first: short of the pull, the diamond would
 * cancel the order after the fee was taken.
 */
export async function submitPayoutAddress(
  { orders, walletClient, orderId, merchantPublicKey, paymentAddress, fee, sendBatch }: SubmitPayoutAddressParams,
  deps: SubmitPayoutAddressDeps = defaultDeps,
): Promise<void> {
  const { user, actualUsdcAmount } = await deps.ensureAllowance({ orders, walletClient, orderId });
  const payout = { orderId, paymentAddress, merchantPublicKey, updatedFiatAmount: 0n };

  if (!fee || fee.amount <= 0n) {
    const setUpiResult = await orders.setSellOrderUpiWithFiat.execute({ ...payout, walletClient: toSdkWalletClient(walletClient), waitForReceipt: true });
    if (setUpiResult.isErr()) throw setUpiResult.error;
    return;
  }

  if (!sendBatch) throw new Error("Ruma's fee can only be sent through Pimlico");
  const needed = actualUsdcAmount + fee.amount;
  if ((await deps.balanceOf(user)) < needed) throw new NotEnoughUsdcForFee(needed);

  const prepared = await orders.setSellOrderUpiWithFiat.prepare(payout);
  if (prepared.isErr()) throw prepared.error;
  await sendBatch([
    { to: USDC_ADDRESS_BASE, value: 0n, data: encodeFunctionData({ abi: erc20TransferAbi, functionName: "transfer", args: [fee.treasury, fee.amount] }) },
    { to: prepared.value.to, value: prepared.value.value, data: prepared.value.data },
  ]);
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
