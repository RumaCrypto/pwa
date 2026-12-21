import { formatUnits } from "viem";
import type { Translate } from "@/lib/i18n/i18n-context";
import { errorKey } from "./errors";

const TOO_LOW = /amount is too low/i;
/** Whole digits only: Aurora gives the minimum in the smallest unit of the token sent. */
const MINIMUM = /at least (\d+)$/;

/** Copy for a failed /api/intents call, in the user's language: Aurora's own refusals only come in English. */
export function intentsErrorText(err: unknown, t: Translate, sent?: { symbol: string; decimals: number }): string {
  const key = errorKey(err);
  if (key) return t(key);
  const message = err instanceof Error ? err.message.trim() : "";
  if (!TOO_LOW.test(message)) return t("intents.errors.refused");
  const minimum = MINIMUM.exec(message)?.[1];
  if (!minimum || !sent) return t("intents.errors.tooLow");
  return t("intents.errors.minimum", { amount: formatUnits(BigInt(minimum), sent.decimals), symbol: sent.symbol });
}
