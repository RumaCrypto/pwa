import { FLAGS } from "@/lib/flags";
import { findInCauses } from "@/lib/gas/gas-error";
import { NotEnoughUsdcForGas } from "@/lib/gas/pimlico/sender";
import type { OwnWalletToken } from "./config";

/** The gas a send could not cover with what it left behind, or null when it failed for another reason. */
export function gasShortfall(err: unknown): bigint | null {
  return findInCauses(err, (e): e is NotEnoughUsdcForGas => e instanceof NotEnoughUsdcForGas)?.neededUsdc ?? null;
}

/** What to send after a shortfall: the gas it asked for, plus 20% in case fees move. */
export function holdBackGas(amount: bigint, shortfall: bigint): bigint {
  return amount - (shortfall * 6n) / 5n;
}

/**
 * The token pays its own gas (Pimlico erc20 mode on Arbitrum/Optimism), so it
 * can never send its whole balance. Sponsored tokens and ETH can.
 */
export function paysOwnGas(token: OwnWalletToken, pimlico: boolean = FLAGS.gasPimlico): boolean {
  return pimlico && token.address !== null && token.gasToken;
}

/** A token whose gas is sponsored: its transfer must be of the whole on-chain balance. */
export function sendsWholeBalance(token: OwnWalletToken): boolean {
  return token.address !== null && !token.gasToken;
}
