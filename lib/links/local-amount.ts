import { LOCALES, type Language } from "../i18n/languages";
import type { CurrencyCode } from "../money/currencies";

/** About how much it is in someone's own currency, such as "≈ 79.000 COP". Null when that is dollars. */
export function approxLocal(units: bigint, rate: number | null, currency: CurrencyCode, language: Language): string | null {
  if (currency === "USD" || rate === null || units <= 0n) return null;
  const value = (Number(units) / 1e6) * rate;
  const digits = value >= 100 ? 0 : 2;
  const number = new Intl.NumberFormat(LOCALES[language], { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
  // The code, not "$": several currencies share that sign.
  return `≈ ${number} ${currency}`;
}
