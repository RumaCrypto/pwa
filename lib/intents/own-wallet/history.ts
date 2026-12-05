import { isConversionSettled, type OwnWalletConversion } from "./conversions";

/**
 * Splits conversions into "En curso" and "Completados". Hidden: records with no
 * transfer hash that failed (nothing left the wallet, and in Pimlico erc20-gas
 * mode the first attempt always leaves one) or were abandoned past their deadline.
 */
export function historyConversions(conversions: readonly OwnWalletConversion[], now: Date) {
  const visible = conversions.filter((c) => {
    if (c.transferTxHash) return true;
    if (c.phase === "transfer_failed") return false;
    return isConversionSettled(c.phase) || now.getTime() <= c.deadline.getTime();
  });
  return {
    inProgress: visible.filter((c) => !isConversionSettled(c.phase)),
    completed: visible.filter((c) => isConversionSettled(c.phase)),
  };
}
