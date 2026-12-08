import { FLAGS } from "@/lib/flags";
import { findInCauses } from "@/lib/gas/gas-error";
import { NotEnoughUsdcForGas } from "@/lib/gas/pimlico/sender";
import type { TranslationKey } from "@/lib/i18n/translations";
import type { OwnWalletToken } from "./config";

/** The gas a send could not cover with what it left behind, or null when it failed for another reason. */
export function gasShortfall(err: unknown): bigint | null {
  return findInCauses(err, (e): e is NotEnoughUsdcForGas => e instanceof NotEnoughUsdcForGas)?.neededUsdc ?? null;
}

/** Headroom over a cost priced before quoting: it moves a few units before the send. */
const GAS_MARGIN_BPS = 1000n;

/** `cost` plus the margin, rounded up. */
export function gasWithMargin(cost: bigint): bigint {
  return cost + (cost * GAS_MARGIN_BPS + 9_999n) / 10_000n;
}

/** Sends retried after a gas shortfall. */
export const GAS_RETRIES = 2;

/**
 * What to send after a shortfall. The first retry keeps back exactly the gas asked for
 * (already its most at that max fee), leaving nothing extra behind. Every retry is priced
 * afresh, so a second shortfall means the fee rose: that one adds 20% for it to keep moving.
 */
export function holdBackGas(balance: bigint, shortfall: bigint, retry: number = 0): bigint {
  return balance - (retry === 0 ? shortfall : (shortfall * 6n) / 5n);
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
