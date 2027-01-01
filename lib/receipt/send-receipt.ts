import { toUsdcUnits } from "../fees/ramp-fee";
import { settledOr } from "../money/live-quote";
import type { Order } from "../send/orders";
import { receiptSender, type SendReceiptData } from "./receipt";

/** The contact's name as saved, unless it is an email or an address, as an unsaved wallet's is. */
function recipientName(contactName: string | undefined): string | null {
  const name = contactName?.trim();
  return name && !/@|0x[0-9a-f]{4}/i.test(name) ? name : null;
}

/** A completed send's receipt. Never holds the payout details. `username`: the sender's, as they chose it. */
export function sendReceipt(order: Order, contactName: string | undefined, username: string | null): SendReceiptData {
  const { quote, placeTxHash, networkCost } = order;
  return {
    txHash: placeTxHash,
    units: toUsdcUnits(quote.send).toString(),
    from: receiptSender(username),
    to: recipientName(contactName),
    paidAt: Math.floor((order.completedAt ?? order.createdAt).getTime() / 1_000),
    networkCost,
    ...(order.kind === "p2p" && { bank: { received: settledOr(order.actualFiatAmount, quote.receive), orderId: order.id } }),
  };
}
