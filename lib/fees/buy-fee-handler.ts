import type { Address, Hex } from "viem";
import { fromMinor } from "@/lib/money/money";
import { buyFeeProblem, parseSignedAuthorization, transferWithAuthorizationData, type SignedAuthorization } from "./buy-fee-authorization";
import type { BuyFeeStore } from "./buy-fee-store";
import type { FeeConfig } from "@p2pdotme/sdk/orders";
import { rampFeeOn, toUsdcUnits, waivesMinimum, type RampFee } from "./ramp-fee";

/** The slice of a p2p.me order the handler reads (6-decimal amounts). */
export interface BuyFeeOrder {
  type: "buy" | "sell" | "pay";
  status: "placed" | "accepted" | "paid" | "completed" | "cancelled";
  user: Address;
  usdcAmount: bigint;
  /** p2p.me's currency code, e.g. "BRL". */
  currency: string;
}

export interface BuyFeeDeps {
  store: BuyFeeStore;
  fee: RampFee;
  /** Null when p2p.me does not know the order (yet). */
  getOrder(orderId: bigint): Promise<BuyFeeOrder | null>;
  /** p2p.me's small-order fee config for a currency; null when unreadable. */
  getFeeConfig(currency: string): Promise<FeeConfig | null>;
  /** EIP-712 check that accepts ERC-1271, so 7702-delegated wallets pass. */
  verifySignature(auth: SignedAuthorization): Promise<boolean>;
  ownsWallet(userId: string, address: Address): Promise<boolean>;
  usdcBalance(owner: Address): Promise<bigint>;
  authorizationUsed(from: Address, nonce: Hex): Promise<boolean>;
  /** Sends a USDC call from Ruma's fee wallet and waits for it. */
  submit(data: Hex): Promise<{ hash: Hex; status: "success" | "reverted" | "timeout" }>;
  /** A sent fee transaction's outcome; null while it has no receipt. */
  receiptStatus(hash: Hex): Promise<"success" | "reverted" | null>;
  nowSeconds(): number;
}

export type HandlerResult = { status: number; body: Record<string, unknown> };

const fail = (status: number, error: string): HandlerResult => ({ status, body: { error } });
/** Longer than a submit plus its receipt. */
const COLLECT_LOCK_MS = 90_000;
/** A sent fee transaction without a receipt is sent again only after this. */
const RESEND_AFTER_S = 10 * 60;
/** Reverted fee transactions before giving up on an order. */
const MAX_REVERTS = 3;

const orderIdOf = (raw: unknown): bigint | null => (typeof raw === "string" && /^\d{1,30}$/.test(raw) ? BigInt(raw) : null);

/** The fee a buy or QR pay order of `usdcAmount` (6 decimals) owes, in USDC units; same rule as the client's quote. */
export function expectedBuyFee(usdcAmount: bigint, fee: RampFee, fees: FeeConfig | null = null, kind: "buy" | "pay" = "buy"): bigint {
  const usdc = fromMinor(usdcAmount / 10_000n, "USD");
  return toUsdcUnits(rampFeeOn(usdc, fee, { waiveMinimum: waivesMinimum(usdc, kind, fees) }));
}

/** Checks a buy or QR pay order's signed fee authorization against the order on chain and saves it. */
export async function registerBuyFee(body: unknown, userId: string, deps: BuyFeeDeps): Promise<HandlerResult> {
  const b = (body ?? {}) as Record<string, unknown>;
  const orderId = orderIdOf(b.orderId);
  const auth = parseSignedAuthorization(b.auth);
  if (orderId === null || !auth) return fail(400, "invalid request");
  if (!deps.fee.enabled || !deps.fee.treasury) return fail(400, "fees off");
  if (!(await deps.ownsWallet(userId, auth.from))) return fail(403, "not your wallet");

  const order = await deps.getOrder(orderId);
  if (!order) return fail(404, "order not found");
  if ((order.type !== "buy" && order.type !== "pay") || order.user.toLowerCase() !== auth.from.toLowerCase()) return fail(400, "not this wallet's buy or pay order");
  if (order.status === "cancelled") return fail(400, "order cancelled");

  const problem = buyFeeProblem(auth, {
    from: order.user,
    treasury: deps.fee.treasury,
    value: expectedBuyFee(order.usdcAmount, deps.fee, await deps.getFeeConfig(order.currency), order.type),
    nowSeconds: deps.nowSeconds(),
  });
  if (problem) return fail(400, problem);
  if (!(await deps.verifySignature(auth))) return fail(400, "bad signature");

  const added = await deps.store.add({ orderId: orderId.toString(), userId, auth, status: "pending" });
  return added ? { status: 200, body: { ok: true } } : fail(409, "already registered");
}

export type CollectOutcome = "collected" | "pending" | "dropped" | "already" | "missing" | "busy";

/**
 * Charges a completed buy or QR pay order's fee from Ruma's fee wallet. Never sends
 * while the order is open, when the authorization is already spent, or when
 * the user's balance cannot cover it: that last one stays pending for the
 * sweep, so no gas is wasted on a send that would revert.
 */
export async function collectBuyFee(orderId: string, deps: BuyFeeDeps): Promise<CollectOutcome> {
  const record = await deps.store.get(orderId);
  if (!record) return "missing";
  if (record.status !== "pending") return record.status === "collected" ? "already" : "dropped";
  if (!(await deps.store.lock(orderId, COLLECT_LOCK_MS))) return "busy";

  try {
    const { auth } = record;
    const now = deps.nowSeconds();
    if (record.txHash) {
      const sent = await deps.receiptStatus(record.txHash);
      if (sent === "success") {
        await deps.store.update(orderId, { status: "collected" });
        return "collected";
      }
      if (sent === null && now - (record.sentAt ?? 0) < RESEND_AFTER_S) return "pending";
    }
    // Spent, but not by our transaction: the user cancelled it.
    if (await deps.authorizationUsed(auth.from, auth.nonce)) {
      await deps.store.setStatus(orderId, "dropped");
      return "dropped";
    }
    if (BigInt(now) >= auth.validBefore) {
      await deps.store.setStatus(orderId, "dropped");
      return "dropped";
    }

    const order = await deps.getOrder(BigInt(orderId));
    if (!order) return "pending";
    if (order.status === "cancelled") {
      await deps.store.setStatus(orderId, "dropped");
      return "dropped";
    }
    if (order.status !== "completed") return "pending";
    if ((await deps.usdcBalance(auth.from)) < auth.value) return "pending";

    const { hash, status } = await deps.submit(transferWithAuthorizationData(auth));
    if (status === "timeout") {
      await deps.store.update(orderId, { txHash: hash, sentAt: now });
      return "pending";
    }
    if (status === "reverted") {
      const reverts = (record.reverts ?? 0) + 1;
      console.warn(`[buy-fee] order ${orderId}: fee transaction ${hash} reverted (${reverts}/${MAX_REVERTS})`);
      await deps.store.update(orderId, { reverts, ...(reverts >= MAX_REVERTS ? { status: "dropped" as const } : {}) });
      return reverts >= MAX_REVERTS ? "dropped" : "pending";
    }
    await deps.store.update(orderId, { status: "collected", txHash: hash });
    return "collected";
  } finally {
    await deps.store.unlock(orderId);
  }
}

/** The client asks for its own order once it sees it completed. */
export async function collectBuyFeeFor(body: unknown, userId: string, deps: BuyFeeDeps): Promise<HandlerResult> {
  const orderId = orderIdOf((body as Record<string, unknown> | null)?.orderId);
  if (orderId === null) return fail(400, "invalid request");
  const record = await deps.store.get(orderId.toString());
  if (!record) return fail(404, "no fee for this order");
  if (record.userId !== userId) return fail(403, "not your order");
  return { status: 200, body: { outcome: await collectBuyFee(orderId.toString(), deps) } };
}

/** The cron's backup: tries every pending fee once; returns how many it collected. */
export async function sweepBuyFees(deps: BuyFeeDeps): Promise<number> {
  let collected = 0;
  for (const record of await deps.store.pending()) {
    try {
      if ((await collectBuyFee(record.orderId, deps)) === "collected") collected++;
    } catch (error) {
      console.error(`[buy-fee] order ${record.orderId}: ${error instanceof Error ? error.message : "collect failed"}`);
    }
  }
  return collected;
}
