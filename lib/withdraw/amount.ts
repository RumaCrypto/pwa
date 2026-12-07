import { CURRENCIES } from "@/lib/money/currencies";
import { add, fromMinor, type Money } from "@/lib/money/money";
import { ORDER_GAS_RESERVE } from "@/lib/send/approval";
import { feeOn } from "@/lib/send/quote";

const TO_SDK_SCALE = 10_000n;

/** What else a send takes from the balance besides itself and Ruma's fee. */
export type Reserve = (send: Money) => Money;

/** The gas of placing, plus p2p.me's small-order fee when it applies; fees null when unread. */
export function sellReserve(fees: { smallOrderThreshold: bigint; smallOrderFixedFeeSell: bigint } | null): Reserve {
  return (send) => {
    let units = ORDER_GAS_RESERVE;
    if (fees && send.amount * TO_SDK_SCALE <= fees.smallOrderThreshold) units += fees.smallOrderFixedFeeSell;
    return fromMinor((units + TO_SDK_SCALE - 1n) / TO_SDK_SCALE, send.currency);
  };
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

/** Whether a send, its fee and the reserve, together, fit in the balance. */
export function fitsBalance(send: Money, balance: Money, reserve?: Reserve): boolean {
  const total = add(send, feeOn(send));
  return (reserve ? add(total, reserve(send)) : total).amount <= balance.amount;
}

/**
 * The largest send whose total (send plus Ruma's fee) still fits, and that
 * stays within `limit` (the sell limit, in USDC) when one is known. Binary
 * search: the fee has a minimum and rounds up, so there is no closed form.
 */
export function maxSend(balance: Money, limit?: Money | null, reserve?: Reserve): Money {
  const fits = (c: bigint) => fitsBalance(fromMinor(c, balance.currency), balance, reserve);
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
export function shareOfMax(balance: Money, percent: number, limit?: Money | null, reserve?: Reserve): Money {
  const max = maxSend(balance, limit, reserve);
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
