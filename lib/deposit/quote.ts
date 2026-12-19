import type { CurrencyCode } from "@/lib/money/currencies";
import { currencyForCountry } from "@/lib/money/currencies";
import type { FeeConfig } from "@p2pdotme/sdk/orders";
import { RAMP_FEE, rampFeeOn, waivesMinimum } from "@/lib/fees/ramp-fee";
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

const UNITS_PER_CENT = 10_000n;

/** USDC units `local` pays for; p2p.me's small-order fee comes out of them when it applies. */
function splitLocal(local: Money, rate: number, fees: FeeConfig | null): { usdcUnits: bigint; feeUnits: bigint } {
  const gross = (local.amount * UNITS_PER_CENT * 1_000_000n) / BigInt(Math.round(rate * 1_000_000));
  const feeUnits = fees && gross > 0n && gross <= fees.smallOrderThreshold ? fees.smallOrderFixedFeeBuy : 0n;
  return { usdcUnits: gross > feeUnits ? gross - feeUnits : 0n, feeUnits };
}

/** `rate` is local units per USDC, so converting `local` -> USDC divides by it. */
export function buildDepositQuote(local: Money, rate: number, country: string, p2pFees: FeeConfig | null = null): DepositQuote {
  const { usdcUnits, feeUnits } = splitLocal(local, rate, p2pFees);
  const usdc = fromMinor(usdcUnits / UNITS_PER_CENT, "USD");
  const orderFee = fromMinor((feeUnits + UNITS_PER_CENT - 1n) / UNITS_PER_CENT, "USD");
  // The server checks the signed fee against this same rule.
  const fee = rampFeeOn(usdc, RAMP_FEE, { waiveMinimum: waivesMinimum(usdc, "buy", p2pFees) });

  return { local, usdc, usdcUnits, orderFee, fee, rate, country };
}
