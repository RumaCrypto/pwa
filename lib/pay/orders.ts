import type { Address } from "viem";
import type { TimelineStepState } from "@/components/ui/timeline";
import type { PayQuote } from "./quote";

export const STAGES = ["funded", "matched", "paying", "settled"] as const;
export type Stage = (typeof STAGES)[number];

/**
 * Terminal failure reasons the tracking screen distinguishes copy for.
 * "cancelled" is the protocol actually cancelling the order on-chain;
 * "timeout" is this app giving up on polling, with the order's true status
 * still unknown; "error" covers a signature rejection, a reverted tx, or a
 * network failure at any step after the order was placed.
 */
export type OrderFailureReason = "cancelled" | "timeout" | "error";

/**
 * Real lifecycle phases, driven by polling the diamond contract — not by
 * elapsed time. A PAY order only knows *where* to send fiat once the user
 * scans the business' QR, which the SDK's own reference flow does after a
 * merchant accepts (not before): "awaiting_scan" is that window — a merchant
 * has matched but is waiting on the encrypted payment address.
 */
export type OrderPhase = "awaiting_merchant" | "awaiting_scan" | "awaiting_completion" | "completed" | "failed";

export interface Order {
  /** The on-chain order id, from the `OrderPlaced` event in the placement receipt. */
  id: string;
  quote: PayQuote;
  createdAt: Date;
  /** The wallet that placed it, the only one its fee is charged to; absent on older orders. */
  userAddress?: Address;

  p2pOrderId: bigint;
  placeTxHash: `0x${string}`;
  /** This order's network cost, as `serializeNetworkCost` writes it; absent on older orders (shown as "included"). */
  networkCost?: string;
  phase: OrderPhase;
  failureReason?: OrderFailureReason;
  errorMessage?: string;

  /** Set before sending Ruma's fee, so it is never sent twice; cleared only when nothing went out. */
  rumaFeeAttempted?: boolean;
  /** Set once Ruma's fee was collected, after the order completed. */
  rumaFeeCharged?: boolean;

  /** Set as soon as a merchant is seen accepting, before the QR is even scanned. */
  acceptedMerchant?: string;
  /** The accepted merchant's ECIES public key — needed to encrypt the scanned address. */
  merchantPubkey?: string;
  /** The order's fiat amount at acceptance time — kept for reference; the payout is sent with `updatedFiatAmount: 0n` (order unchanged). */
  pendingFiatAmount?: bigint;
  /** The business' payment address, parsed from the QR once the user scans it. */
  paymentAddress?: string;
  actualUsdcAmount?: bigint;
  actualFiatAmount?: bigint;
  completedAt?: Date;
}

export function stageIndex(stage: Stage): number {
  return STAGES.indexOf(stage);
}

/** Where the order visually sits, regardless of whether it's still moving or has failed. */
export function stageFor(order: Order): Stage {
  if (order.phase === "completed") return "settled";
  if (order.phase === "awaiting_completion") return "paying";
  if (order.phase === "awaiting_scan" || order.acceptedMerchant) return "matched";
  return "funded";
}

export function stageState(stage: Stage, order: Order): TimelineStepState {
  const index = stageIndex(stage);
  const current = stageIndex(stageFor(order));

  if (index < current) return "done";
  if (index > current) return "pending";
  return order.phase === "completed" ? "done" : "current";
}

/** A rough step-based fill, since there's no meaningful continuous progress to show. */
export function progressFor(order: Order): number {
  return (stageIndex(stageFor(order)) + 1) / STAGES.length;
}

export function isTerminal(order: Order): boolean {
  return order.phase === "completed" || order.phase === "failed";
}
