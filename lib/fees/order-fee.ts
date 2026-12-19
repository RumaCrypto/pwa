import type { Money } from "@/lib/money/money";
import type { StoredBuyFee } from "./buy-fee-client";

/** The slice of a buy, sell or QR pay order these read. */
interface FeeOrder {
  phase: string;
  failureReason?: string;
  quote: { fee: Money };
  buyFee?: StoredBuyFee;
  rumaFeeCharged?: boolean;
}

/** Ruma's fee for a completed order's receipt: shown while the server is still collecting it, so it never appears late. */
export function feeOnReceipt(order: FeeOrder): Money | null {
  const due = order.buyFee?.registered && !order.buyFee.dropped;
  return order.rumaFeeCharged || due ? order.quote.fee : null;
}

/** Whether a cancelled order had a signed fee that was never charged. */
export function feeWaivedByCancel(order: FeeOrder): boolean {
  return order.phase === "failed" && order.failureReason === "cancelled" && !!order.buyFee && !order.rumaFeeCharged;
}
