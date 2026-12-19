import { CURRENCIES } from "@/lib/money/currencies";
import { add, fromMinor, type Money } from "@/lib/money/money";
import { ORDER_GAS_RESERVE } from "@/lib/send/approval";
import { RAMP_FEE, rampFeeOn, waivesMinimum } from "@/lib/fees/ramp-fee";
import type { FeeConfig } from "@p2pdotme/sdk/orders";

const TO_SDK_SCALE = 10_000n;

type SellFees = FeeConfig;
/** A sale to a bank (sell) or a QR payment (pay); p2p.me bills each its own small-order fee. */
export type PullKind = "sell" | "pay";

/** What set Ruma's fee: its percentage, its minimum, or the 2% cap on that minimum. */
export type FeeRule = "rate" | "minimum" | "cap";

/** Ruma's fee, without the minimum when p2p.me bills its small-order fee. */
const feeOn = (send: Money, fees: SellFees | null, kind: PullKind) =>
  rampFeeOn(send, RAMP_FEE, { waiveMinimum: waivesMinimum(send, kind, fees) });

/** USDC units to cents, rounded up. */
const toCents = (units: bigint, currency: Money["currency"]) => fromMinor((units + TO_SDK_SCALE - 1n) / TO_SDK_SCALE, currency);

/** p2p.me's small-order fee on a sale or payment, at or under its threshold. */
export function orderFeeOn(send: Money, fees: SellFees | null, kind: PullKind = "sell"): Money {
  const applies = fees && send.amount > 0n && send.amount * TO_SDK_SCALE <= fees.smallOrderThreshold;
  return toCents(applies ? (kind === "pay" ? fees.smallOrderFixedFeePay : fees.smallOrderFixedFeeSell) : 0n, send.currency);
}

/** The gas of placing, plus p2p.me's small-order fee when it applies; fees null when unread. */
export function sellReserve(fees: SellFees | null, kind: PullKind = "sell"): (send: Money) => Money {
  return (send) => add(toCents(ORDER_GAS_RESERVE, send.currency), orderFeeOn(send, fees, kind));
}

/**
 * What a sale costs, itemized: Ruma's fee (and what set it), the
 * network (a ceiling, not a charge), p2p.me's small-order fee, and the total
 * that leaves the balance.
 */
export function sendCosts(send: Money, fees: SellFees | null, kind: PullKind = "sell") {
  const fee = feeOn(send, fees, kind);
  const network = toCents(ORDER_GAS_RESERVE, send.currency);
  const orderFee = orderFeeOn(send, fees, kind);
  const overRate = fee.amount > rampFeeOn(send, RAMP_FEE, { waiveMinimum: true }).amount;
  const feeRule: FeeRule = !overRate ? "rate" : fee.amount < RAMP_FEE.minCents ? "cap" : "minimum";
  return { fee, feeRule, network, orderFee, total: add(add(add(send, fee), network), orderFee) };
}

/**
 * The USDC balance in cents, truncated. fromDecimalString rounds half up, which
 * would turn 9.995 USDC into $10.00 and offer more than is there.
 */
export function balanceToMoney(balance: string): Money {
  const [whole, fraction = ""] = balance.trim().split(".");
  const cents = BigInt((whole || "0") + fraction.padEnd(2, "0").slice(0, 2));
  return fromMinor(cents, "USD");
}

/**
 * Whether a send and Ruma's fee fit in the balance. With `fees` (p2p.me's
 * config, null when unread) the gas and small-order fee count too, and the
 * fee follows the sale's own rule.
 */
export function fitsBalance(send: Money, balance: Money, fees?: SellFees | null, kind: PullKind = "sell"): boolean {
  const total = add(send, feeOn(send, fees ?? null, kind));
  return (fees === undefined ? total : add(total, sellReserve(fees, kind)(send))).amount <= balance.amount;
}

/**
 * The largest send whose total (send plus Ruma's fee) still fits, and that
 * stays within `limit` (the sell limit, in USDC) when one is known. Binary
 * search: the fee has a minimum and rounds up, so there is no closed form.
 */
export function maxSend(balance: Money, limit?: Money | null, fees?: SellFees | null, kind: PullKind = "sell"): Money {
  const fits = (c: bigint) => fitsBalance(fromMinor(c, balance.currency), balance, fees, kind);
  let low = 0n;
  let high = balance.amount > 0n ? balance.amount : 0n;
  while (low < high) {
    const mid = (low + high + 1n) / 2n;
    if (fits(mid)) low = mid;
    else high = mid - 1n;
  }
  let cents = low;
  if (limit && limit.amount < cents) cents = limit.amount > 0n ? limit.amount : 0n;
  return fromMinor(cents, balance.currency);
}

/** A share of the max send, rounded down to the cent so it always fits too. */
export function shareOfMax(balance: Money, percent: number, limit?: Money | null, fees?: SellFees | null): Money {
  const max = maxSend(balance, limit, fees);
  return fromMinor((max.amount * BigInt(percent)) / 100n, balance.currency);
}

/** Money as the keypad's draft: "." separator, no trailing zeros ("12.5", "25"). */
export function toDraft(money: Money): string {
  const decimals = CURRENCIES[money.currency].decimals;
  const padded = money.amount.toString().padStart(decimals + 1, "0");
  const whole = padded.slice(0, -decimals);
  const fraction = padded.slice(-decimals).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}
