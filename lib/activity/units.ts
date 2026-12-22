import { fromMinor, type Money } from "@/lib/money/money";

/** USDC units (6 decimals) as dollars, rounded to the cent. */
export function usdcUnitsToMoney(units: bigint): Money {
  const half = units < 0n ? -5_000n : 5_000n;
  return fromMinor((units + half) / 10_000n, "USD");
}
