import type { SupportedCurrency } from "@p2pdotme/sdk/qr-parsers";

import type { CurrencyCode } from "@/lib/money/currencies";
import { currencyForCountry } from "@/lib/money/currencies";
import { sdkCurrencyForCountry } from "@/lib/contacts/contacts";
import type { FeeConfig } from "@p2pdotme/sdk/orders";
import { RAMP_FEE, rampFeeOn, waivesMinimum } from "@/lib/fees/ramp-fee";
import { add, convert, type Money } from "@/lib/money/money";
import { orderFeeOn } from "@/lib/withdraw/amount";

export interface PayQuote {
  /** What the business is asking for, in its local currency. */
  local: Money;
  /** USDC debited to cover it, before the fee — mirrors `send.total`'s role but in reverse. */
  usdc: Money;
  fee: Money;
  /** p2p.me's small-order fee; absent on orders stored before it was shown. */
  orderFee?: Money;
  /** What actually leaves the balance: usdc, fee and p2p.me's fee. */
  total: Money;
  /** 1 USDC = `rate` units of `local.currency`, locked in at order placement. */
  rate: number;
  country: string;
  /** The fee is charged on chain; orders stored before that only showed it. */
  feeOnChain?: boolean;
}

export function localCurrencyForCountry(country: string): CurrencyCode {
  return currencyForCountry(country) ?? "USD";
}

/**
 * Every country this app lets a PAY order target supports it (none of
 * Colombia, Peru, Ecuador, Venezuela, Argentina, Bolivia, or Brazil disable
 * PAY), so this cast just narrows `sdkCurrencyForCountry`'s general
 * `CurrencyCode` result to the subset `parseQR` accepts.
 */
export function payCurrencyForCountry(country: string): SupportedCurrency {
  return sdkCurrencyForCountry(country) as SupportedCurrency;
}

/** `rate` is local units per USDC, so converting `local` -> USDC divides by it. */
export function buildPayQuote(local: Money, rate: number, country: string, p2pFees: FeeConfig | null = null): PayQuote {
  const usdc = convert(local, 1 / rate, "USD");
  const fee = rampFeeOn(usdc, RAMP_FEE, { waiveMinimum: waivesMinimum(usdc, "pay", p2pFees) });
  const orderFee = orderFeeOn(usdc, p2pFees, "pay");

  return {
    local,
    usdc,
    fee,
    orderFee,
    total: add(add(usdc, fee), orderFee),
    rate,
    country,
    feeOnChain: true,
  };
}
