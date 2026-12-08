import type { TranslationKey } from "@/lib/i18n/translations";
import type { OwnWalletConversion } from "./conversions";
import type { ConversionProgress } from "./execute";

/** The convert button's label for the step under way; null before the first one. */
export function convertButtonKey(step: ConversionProgress["step"] | null): TranslationKey {
  switch (step) {
    case "quoting":
      return "intents.own.convert.quoting";
    case "pricing":
      return "intents.own.convert.pricing";
    case "sending":
    case "sent":
      return "intents.own.convert.sending";
    default:
      return "intents.own.convert.converting";
  }
}

/** A progress listener that hands over the sent conversion once. */
export function sentOnce(onSent: (conversion: OwnWalletConversion) => void): (progress: ConversionProgress) => void {
  let done = false;
  return (progress) => {
    if (progress.step !== "sent" || done) return;
    done = true;
    onSent(progress.conversion);
  };
}
