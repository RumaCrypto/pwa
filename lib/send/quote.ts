import type { FeeConfig } from "@p2pdotme/sdk/orders";
import { RAMP_FEE, rampFeeOn, waivesMinimum } from "@/lib/fees/ramp-fee";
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

/** Ruma's fee on a sale through p2p.me; `fees` (p2p.me's config) drops the minimum on small orders. */
export function feeOn(amount: Money, fees: FeeConfig | null = null): Money {
  return rampFeeOn(amount, RAMP_FEE, { waiveMinimum: waivesMinimum(amount, "sell", fees) });
}

/** `fee: "none"` for a plain USDC transfer to a Ruma contact, which is free. */
export function buildQuote(
  send: Money,
  rate: number,
  to: CurrencyCode,
  at: Date = new Date(),
  opts: { fee?: "ramp" | "none"; p2pFees?: FeeConfig | null } = {}
): Quote {
  const fee = opts.fee === "none" ? fromMinor(0n, send.currency) : feeOn(send, opts.p2pFees);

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
