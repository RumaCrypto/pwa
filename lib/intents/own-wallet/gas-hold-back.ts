import { FLAGS } from "@/lib/flags";
import { findInCauses } from "@/lib/gas/gas-error";
import { NotEnoughUsdcForGas } from "@/lib/gas/pimlico/sender";
import type { TranslationKey } from "@/lib/i18n/translations";
import type { OwnWalletToken } from "./config";

/** The gas a send could not cover with what it left behind, or null when it failed for another reason. */
export function gasShortfall(err: unknown): bigint | null {
  return findInCauses(err, (e): e is NotEnoughUsdcForGas => e instanceof NotEnoughUsdcForGas)?.neededUsdc ?? null;
}

/** What to send after a shortfall: less exactly the gas it asked for (already its most at the max fee). */
export function holdBackGas(amount: bigint, shortfall: bigint): bigint {
  return amount - shortfall;
}

/**
 * Hold-back retries after the first try. The first shortfall is priced on a
 * one-unit probe; the real operation can cost a bit more, so a second retry
 * holds back what it asked for.
 */
export const MAX_GAS_RETRIES = 2;

/** Whether to retry after `short`: only while it is more than what is already held back. */
export function retryHoldingBack(short: bigint | null, heldBack: bigint, retries: number): short is bigint {
  return short !== null && short > heldBack && retries < MAX_GAS_RETRIES;
}

/**
 * The token pays its own gas (Pimlico erc20 mode off Base), so it
 * can never send its whole balance. Sponsored tokens and ETH can.
 */
export function paysOwnGas(token: OwnWalletToken, pimlico: boolean = FLAGS.gasPimlico): boolean {
  return pimlico && token.address !== null && token.gasToken;
}

/** A token whose gas is sponsored: its transfer must be of the whole on-chain balance. */
export function sendsWholeBalance(token: OwnWalletToken): boolean {
  return token.address !== null && !token.gasToken;
}

/**
 * Label for Convertir's estimate. It quotes the whole balance, but a token paying
 * its own gas converts less (the hold-back); sizing that needs Pimlico's estimate,
 * which needs the wallet's 7702 signature first, so it reads "hasta".
 */
export function receiveLabelKey(token: OwnWalletToken, pimlico: boolean = FLAGS.gasPimlico): TranslationKey {
  return paysOwnGas(token, pimlico) ? "intents.own.convert.receiveUpTo" : "intents.own.convert.receive";
}
