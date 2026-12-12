import type { CurrencyCode } from "@/lib/money/currencies";
import { currencyForCountry } from "@/lib/money/currencies";
import type { FeeConfig } from "@p2pdotme/sdk/orders";
import { RAMP_FEE, rampFeeOn, waivesMinimum } from "@/lib/fees/ramp-fee";
import { convert, type Money } from "@/lib/money/money";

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

/** `rate` is local units per USDC, so converting `local` -> USDC divides by it. */
export function buildDepositQuote(local: Money, rate: number, country: string, p2pFees: FeeConfig | null = null): DepositQuote {
  const usdc = convert(local, 1 / rate, "USD");
  // The server checks the signed fee against this same rule.
  const fee = rampFeeOn(usdc, RAMP_FEE, { waiveMinimum: waivesMinimum(usdc, "buy", p2pFees) });

  return { local, usdc, fee, rate, country };
}
