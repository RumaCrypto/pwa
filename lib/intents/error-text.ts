import { formatUnits } from "viem";
import type { Translate } from "@/lib/i18n/i18n-context";
import { IntentsApiError } from "./api";
import { errorKey } from "./errors";

const TOO_LOW = /amount is too low/i;
const NO_LIQUIDITY = /no liquidity/i;
/** Whole digits only: Aurora gives the minimum in the smallest unit of the token sent. */
const MINIMUM = /at least (\d+)$/;

/** Nobody quotes this token at this amount right now; it may work later or with more. */
export function isNoLiquidity(err: unknown): boolean {
  return err instanceof IntentsApiError && NO_LIQUIDITY.test(err.message);
}

/** Aurora won't take this amount, but may take a larger one. */
export function isAmountRefused(err: unknown): boolean {
  return isNoLiquidity(err) || (err instanceof IntentsApiError && TOO_LOW.test(err.message));
}

/** Copy for a failed /api/intents call, in the user's language: Aurora's own refusals only come in English. */
export function intentsErrorText(err: unknown, t: Translate, sent?: { symbol: string; decimals: number }): string {
  const key = errorKey(err);
  if (key) return t(key);
  const message = err instanceof Error ? err.message.trim() : "";
  if (isNoLiquidity(err)) return t("intents.errors.noLiquidity");
  if (!TOO_LOW.test(message)) return t("intents.errors.refused");
  const minimum = MINIMUM.exec(message)?.[1];
  if (!minimum || !sent) return t("intents.errors.tooLow");
  // At most 6 decimals, rounded up so the amount shown is accepted.
  const unit = 10n ** BigInt(Math.max(sent.decimals - 6, 0));
  const rounded = ((BigInt(minimum) + unit - 1n) / unit) * unit;
  return t("intents.errors.minimum", { amount: formatUnits(rounded, sent.decimals), symbol: sent.symbol });
}
