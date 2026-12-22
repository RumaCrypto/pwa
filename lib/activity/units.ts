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

/** USDC units with all 6 decimals, signed, in the language's number style ("1.234,500000"). */
export function formatUsdcExact(units: bigint, locale: string): string {
  const negative = units < 0n;
  const magnitude = negative ? -units : units;
  const parts = new Intl.NumberFormat(locale).formatToParts(1234.5);
  const decimal = parts.find((p) => p.type === "decimal")?.value ?? ".";
  const whole = new Intl.NumberFormat(locale, { useGrouping: true }).format(magnitude / 1_000_000n);
  const fraction = (magnitude % 1_000_000n).toString().padStart(6, "0");
  return `${negative ? "-" : ""}${whole}${decimal}${fraction}`;
}
