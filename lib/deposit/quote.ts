import type { CurrencyCode } from "@/lib/money/currencies";
import { currencyForCountry } from "@/lib/money/currencies";
import type { FeeConfig } from "@p2pdotme/sdk/orders";
import { RAMP_FEE, rampFeeOn, toUsdcUnits, waivesMinimum } from "@/lib/fees/ramp-fee";
import { fromMinor, type Money } from "@/lib/money/money";

export interface DepositQuote {
  /** What the user pays, in their local currency. */
  local: Money;
  /** USDC the user receives, at p2p.me's buy price and net of `orderFee`, rounded down. */
  usdc: Money;
  /** `usdc` unrounded (6 decimals): what is ordered, so the total to pay is exactly `local`. */
  usdcUnits: bigint;
  /** p2p.me's small-order fee, which it adds to the fiat to pay; absent on older orders. */
  orderFee?: Money;
  /** Ruma's fee, in USD, charged from the USDC once the order completes. */
  fee: Money;
  /** 1 USDC = `rate` units of `local.currency`, locked in at order placement. */
  rate: number;
  country: string;
}

export function localCurrencyForCountry(country: string): CurrencyCode {
  return currencyForCountry(country) ?? "USD";
}

const CENT = 10_000n;

/**
 * What `paid` (the payment in USDC units) buys. The one place fees come out:
 * p2p.me's small-order fee from the USDC ordered, Ruma's from the USDC received.
 */
function splitPaid(paid: bigint, p2pFees: FeeConfig | null): Pick<DepositQuote, "usdc" | "usdcUnits" | "orderFee" | "fee"> {
  const feeUnits = p2pFees && paid > 0n && paid <= p2pFees.smallOrderThreshold ? p2pFees.smallOrderFixedFeeBuy : 0n;
  const usdcUnits = paid > feeUnits ? paid - feeUnits : 0n;
  const usdc = fromMinor(usdcUnits / CENT, "USD");
  return {
    usdc,
    usdcUnits,
    orderFee: fromMinor((feeUnits + CENT - 1n) / CENT, "USD"),
    // The server checks the signed fee against this same rule.
    fee: rampFeeOn(usdc, RAMP_FEE, { waiveMinimum: waivesMinimum(usdc, "buy", p2pFees) }),
  };
}

/** USDC units left of a purchase once Ruma's fee is taken; `usdcUnits` is already net of p2p.me's. */
export function leftAfterFees(quote: Pick<DepositQuote, "usdcUnits" | "fee">): bigint {
  return quote.usdcUnits - toUsdcUnits(quote.fee);
}

/** USDC units to pay for so that at least `needed` is left after the fees, in whole cents. */
export function usdcToBuy(needed: bigint, p2pFees: FeeConfig | null): bigint {
  let paid = needed;
  for (;;) {
    paid = ((paid + CENT - 1n) / CENT) * CENT;
    const left = leftAfterFees(splitPaid(paid, p2pFees));
    if (left >= needed) return paid;
    paid += needed - left;
  }
}

/** `rate` is local units per USDC, so converting `local` -> USDC divides by it. */
export function buildDepositQuote(local: Money, rate: number, country: string, p2pFees: FeeConfig | null = null): DepositQuote {
  const paid = (local.amount * CENT * 1_000_000n) / BigInt(Math.round(rate * 1_000_000));
  return { local, ...splitPaid(paid, p2pFees), rate, country };
}
