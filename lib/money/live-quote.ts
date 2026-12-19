import type { DepositQuote } from "@/lib/deposit/quote";
import { findInCauses } from "@/lib/gas/gas-error";
import type { PayQuote } from "@/lib/pay/quote";
import type { Quote } from "@/lib/send/quote";
import { convert, fromMinor, type Money } from "./money";

const RATE_SCALE = 1_000_000n;
/** Half a cent of fiat, so a price move nobody can see does not reject the order. */
const SLACK = 5_000n;
/** p2p.me's 6-decimal amounts per cent. */
const UNITS_PER_CENT = 10_000n;

/**
 * p2p.me's `fiatAmountLimit` (6 decimals) for an order priced at `rate`: the
 * least a sell or QR payment may pay out ("min"), or the most a buy may cost
 * ("max"). The contract reverts with SlippageExceeded past it; 0 means none.
 */
export function fiatLimit(usdcAmount: bigint, rate: number, bound: "min" | "max"): bigint {
  const fiat = (usdcAmount * BigInt(Math.round(rate * Number(RATE_SCALE)))) / RATE_SCALE;
  if (bound === "max") return fiat + SLACK;
  return fiat > SLACK ? fiat - SLACK : 1n;
}

/** Whether `next` leaves the user worse off than the quote on screen: less received, or more paid. */
export const worsens = {
  sell: (next: Quote, shown: Quote) => next.receive.amount < shown.receive.amount,
  pay: (next: PayQuote, shown: PayQuote) => next.total.amount > shown.total.amount,
  // Net of the fee, which comes out of the USDC received.
  buy: (next: DepositQuote, shown: DepositQuote) =>
    next.usdc.amount - next.fee.amount < shown.usdc.amount - shown.fee.amount,
};

/** A sell quote at a new rate; the fee is on the USDC sold, so it stays. */
export function repriceSell(quote: Quote, rate: number): Quote {
  return { ...quote, rate, receive: convert(quote.send, rate, quote.receive.currency) };
}

/** The price could not be read on confirming; no order was placed. */
export class PriceUnavailable extends Error {
  constructor(cause: unknown) {
    super("The price could not be read", { cause });
    this.name = "PriceUnavailable";
  }
}

/** Whether p2p.me refused the order because the price moved past its limit. */
export function isPriceRejection(error: unknown): boolean {
  const match = (e: unknown): e is Error =>
    e instanceof Error && /0x71c4efed|slippage.?exceeded/i.test(`${e.message} ${(e as { code?: unknown }).code ?? ""}`);
  return findInCauses(error, match) !== null;
}

/** What p2p.me settled (6 decimals) as money, or `quoted` until the order reports it. */
export function settledOr(units: bigint | undefined, quoted: Money): Money {
  return units ? fromMinor((units + UNITS_PER_CENT / 2n) / UNITS_PER_CENT, quoted.currency) : quoted;
}
