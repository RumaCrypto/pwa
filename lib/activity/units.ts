import { fromMinor, type Money } from "@/lib/money/money";
import { CURRENCIES } from "@/lib/money/currencies";
import type { CurrencyCode } from "@/lib/money/currencies";

/** USDC units (6 decimals) as dollars, rounded to the cent. */
export function usdcUnitsToMoney(units: bigint): Money {
  const half = units < 0n ? -5_000n : 5_000n;
  return fromMinor((units + half) / 10_000n, "USD");
}

/**
 * USDC units in another currency at `rate` (that currency per dollar),
 * rounded once at the end so sub-cent dollars aren't lost before converting.
 */
export function usdcUnitsToCurrency(units: bigint, rate: number, to: CurrencyCode): Money {
  const scale = 10 ** (6 - CURRENCIES[to].decimals);
  const magnitude = Math.round((Math.abs(Number(units)) * rate) / scale);
  return fromMinor(BigInt(units < 0n ? -magnitude : magnitude), to);
}
