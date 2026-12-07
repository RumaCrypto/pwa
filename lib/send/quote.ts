import { RAMP_FEE, rampFeeOn } from "@/lib/fees/ramp-fee";
import type { CurrencyCode } from "@/lib/money/currencies";
import { add, convert, fromMinor, type Money } from "@/lib/money/money";

/** The designs promise the recipient a fixed amount for fifteen minutes. */
export const LOCK_MS = 15 * 60_000;

export interface Quote {
  send: Money;
  fee: Money;
  /** What leaves the balance: send plus fee. */
  total: Money;
  rate: number;
  /** What the recipient gets, in their currency. */
  receive: Money;
  lockedAt: Date;
  expiresAt: Date;
  /** The fee is charged on chain; orders stored before that only showed it. */
  feeOnChain?: boolean;
}

/** Ruma's fee on a sale through p2p.me. */
export function feeOn(amount: Money): Money {
  return rampFeeOn(amount, RAMP_FEE);
}

/** `fee: "none"` for a plain USDC transfer to a Ruma contact, which is free. */
export function buildQuote(
  send: Money,
  rate: number,
  to: CurrencyCode,
  at: Date = new Date(),
  opts: { fee?: "ramp" | "none" } = {}
): Quote {
  const fee = opts.fee === "none" ? fromMinor(0n, send.currency) : feeOn(send);

  return {
    send,
    fee,
    total: add(send, fee),
    rate,
    // Converted from the send amount, not the total: the fee is ours, not theirs.
    receive: convert(send, rate, to),
    lockedAt: at,
    expiresAt: new Date(at.getTime() + LOCK_MS),
    feeOnChain: true,
  };
}

export function isExpired(quote: Quote, now: Date = new Date()): boolean {
  return now.getTime() >= quote.expiresAt.getTime();
}

export function secondsLeft(quote: Quote, now: Date = new Date()): number {
  return Math.max(0, Math.ceil((quote.expiresAt.getTime() - now.getTime()) / 1000));
}
