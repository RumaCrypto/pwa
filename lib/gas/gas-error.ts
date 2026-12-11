import type { Translate } from "@/lib/i18n/i18n-context";
import type { Money } from "@/lib/money/money";
import { networkCostMoney, type CostDisplay } from "./operating-costs";
import { NotEnoughUsdcForFee } from "@/lib/send/order-execution";
import { NotEnoughUsdcForGas, SponsorshipRefused } from "./pimlico/sender";
import { InsufficientFundsForGas } from "./pimlico/transport";

/** viem, the p2p.me SDK and sendTransaction each wrap what the transport threw; this is deep enough to reach it. */
const MAX_CAUSE_DEPTH = 8;

/** The first error in the `cause` chain that `match` accepts; stops on cycles. */
export function findInCauses<T extends Error>(error: unknown, match: (e: unknown) => e is T): T | null {
  const seen = new Set<unknown>();
  let current = error;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH && current != null && !seen.has(current); depth++) {
    if (match(current)) return current;
    seen.add(current);
    current = current instanceof Error ? current.cause : undefined;
  }
  return null;
}

/**
 * The `cause` chain on one line per error, outermost first, so a log shows the
 * innermost reason (viem's wrappers hide it in their "Details").
 */
export function describeCauses(error: unknown): string {
  const lines: string[] = [];
  const seen = new Set<unknown>();
  let current = error;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH && current != null && !seen.has(current); depth++) {
    seen.add(current);
    if (!(current instanceof Error)) {
      lines.push(String(current));
      break;
    }
    const { shortMessage, code } = current as { shortMessage?: unknown; code?: unknown };
    const message = typeof shortMessage === "string" ? shortMessage : current.message.split("\n")[0];
    lines.push(`${current.name}${typeof code === "number" ? ` (${code})` : ""}: ${message}`);
    current = current.cause;
  }
  return lines.map((line, i) => (i === 0 ? line : `← ${line}`)).join("\n");
}

/** Whether the network cost could not be paid, so nothing was signed or sent. */
export function isUncoveredGas(error: unknown): boolean {
  return (
    findInCauses(
      error,
      (e): e is NotEnoughUsdcForGas | SponsorshipRefused | InsufficientFundsForGas =>
        e instanceof NotEnoughUsdcForGas || e instanceof SponsorshipRefused || e instanceof InsufficientFundsForGas,
    ) !== null
  );
}

/**
 * Copy for a failed send whose network cost could not be paid, or null when the
 * error is about something else and the caller shows its own message.
 */
export function gasErrorMessage(
  error: unknown,
  t: Translate,
  format: (m: Money) => string,
  display: CostDisplay,
): string | null {
  const short = findInCauses(error, (e): e is NotEnoughUsdcForGas => e instanceof NotEnoughUsdcForGas);
  if (short) {
    const money = networkCostMoney({ kind: "paid", usdc: short.neededUsdc }, display);
    if (money) return t("gas.notEnoughUsdc", { amount: format(money) });
  }
  const forFee = findInCauses(error, (e): e is NotEnoughUsdcForFee => e instanceof NotEnoughUsdcForFee);
  if (forFee) {
    const money = networkCostMoney({ kind: "paid", usdc: forFee.needed }, display);
    if (money) return t("gas.notEnoughForFee", { amount: format(money) });
  }
  if (findInCauses(error, (e): e is InsufficientFundsForGas => e instanceof InsufficientFundsForGas)) return t("gas.insufficientFunds");
  if (findInCauses(error, (e): e is SponsorshipRefused => e instanceof SponsorshipRefused)) return t("gas.notCovered");
  return null;
}
