import { encodeFunctionData, type Address } from "viem";

import { feeCharge } from "@/lib/fees/ramp-fee";
import { mergeNetworkCostField } from "@/lib/gas/operating-costs";
import { NotEnoughUsdcForGas, SponsorshipRefused, type GasCharge, type SendBatch } from "@/lib/gas/pimlico/sender";
import { USDC_ADDRESS_BASE, erc20TransferAbi } from "@/lib/usdc";
import type { Order } from "./orders";

/** "retry": nothing was sent. "unknown": it may have gone out, so it is never sent again. */
export type FeeOutcome = "charged" | "skipped" | "retry" | "unknown";

export interface ChargeCompletionFeeParams {
  orderId: string;
  getOrder: (id: string) => Order | undefined;
  updateOrder: (id: string, patch: Partial<Order>) => unknown;
  getWallet: () => Promise<{ address: Address; sendBatch: SendBatch | null; gasCharges: () => GasCharge[] }>;
}

function feeDue(order: Order | undefined) {
  if (!order || order.phase !== "completed" || order.rumaFeeCharged || order.rumaFeeAttempted) return null;
  return feeCharge(order.quote.fee);
}

/**
 * Sends Ruma's fee for a completed QR payment, from the wallet that placed
 * it. A cancelled order never gets here, so it is never charged. The attempt
 * is stored before sending: losing a fee beats charging it twice.
 */
export async function chargeCompletionFee({ orderId, getOrder, updateOrder, getWallet }: ChargeCompletionFeeParams): Promise<FeeOutcome> {
  if (!feeDue(getOrder(orderId))) return "skipped";
  const wallet = await getWallet().catch(() => null);
  if (!wallet) return "retry";

  // Read again after the wait, with nothing async before the mark: another call may have taken it.
  const order = getOrder(orderId);
  const fee = feeDue(order);
  if (!order || !fee || !wallet.sendBatch) return "skipped";
  // Orders are stored per device, not per account.
  if (order.userAddress?.toLowerCase() !== wallet.address.toLowerCase()) return "skipped";
  updateOrder(orderId, { rumaFeeAttempted: true });

  try {
    await wallet.sendBatch([
      { to: USDC_ADDRESS_BASE, value: 0n, data: encodeFunctionData({ abi: erc20TransferAbi, functionName: "transfer", args: [fee.treasury, fee.amount] }) },
    ]);
  } catch (error) {
    console.warn(`[pay-fee] order ${orderId}:`, error instanceof Error ? error.message : "not charged");
    // Only these two promise nothing was sent.
    if (!(error instanceof SponsorshipRefused || error instanceof NotEnoughUsdcForGas)) return "unknown";
    updateOrder(orderId, { rumaFeeAttempted: false });
    return "retry";
  }
  updateOrder(orderId, { rumaFeeCharged: true, networkCost: mergeNetworkCostField(order.networkCost, wallet.gasCharges) });
  return "charged";
}
