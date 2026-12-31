import type { CurrencyCode } from "@/lib/money/currencies";
import { currencyForCountry } from "@/lib/money/currencies";
import type { FeeConfig } from "@p2pdotme/sdk/orders";
import { RAMP_FEE, rampFeeOn, toUsdcUnits, waivesMinimum } from "@/lib/fees/ramp-fee";
import { convert, fromMinor, type Money } from "@/lib/money/money";

export interface DepositQuote {
  /** What the user pays, in their local currency. */
  local: Money;
  /** USDC the user receives, at p2p.me's buy price. */
  usdc: Money;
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

const buyFee = (usdc: Money, p2pFees: FeeConfig | null) =>
  // The server checks the signed fee against this same rule.
  rampFeeOn(usdc, RAMP_FEE, { waiveMinimum: waivesMinimum(usdc, "buy", p2pFees) });

/** USDC units left of a purchase once Ruma's fee and p2p.me's small-order fee are taken. */
export function leftAfterFees(usdc: Money, p2pFees: FeeConfig | null): bigint {
  const units = toUsdcUnits(usdc);
  const fixed = p2pFees && units <= p2pFees.smallOrderThreshold ? p2pFees.smallOrderFixedFeeBuy : 0n;
  return units - toUsdcUnits(buyFee(usdc, p2pFees)) - fixed;
}

/** USDC units to buy so that at least `needed` is left after the fees, in whole cents. */
export function usdcToBuy(needed: bigint, p2pFees: FeeConfig | null): bigint {
  let usdc = needed;
  for (;;) {
    const cents = (usdc + CENT - 1n) / CENT;
    usdc = cents * CENT;
    const left = leftAfterFees(fromMinor(cents, "USD"), p2pFees);
    if (left >= needed) return usdc;
    usdc += needed - left;
  }
}

/** `rate` is local units per USDC, so converting `local` -> USDC divides by it. */
export function buildDepositQuote(local: Money, rate: number, country: string, p2pFees: FeeConfig | null = null): DepositQuote {
  const usdc = convert(local, 1 / rate, "USD");
  return { local, usdc, fee: buyFee(usdc, p2pFees), rate, country };
}
