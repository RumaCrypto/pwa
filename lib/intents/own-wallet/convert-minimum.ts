import { formatEther } from "viem";
import { LOCALES, type Language } from "@/lib/i18n/languages";
import { ethGasReserve } from "./balances";
import type { OwnWalletNetwork, OwnWalletToken } from "./config";

/** Amounts tried, in USD, when the gas minimum itself gets no quote. Coarse on purpose: liquidity moves. */
const LADDER_USD = [1, 2, 3, 4, 5, 6, 8, 10, 15, 20, 30, 50, 100];

/**
 * The smallest amount that converts right now, in USD: `floorUsd` (what the gas is worth
 * paying for) if it gets a quote, else the first step that does. Null when none does.
 */
export async function findConvertMinimum(floorUsd: number, converts: (usd: number) => Promise<boolean>): Promise<number | null> {
  if (!Number.isFinite(floorUsd)) return null;
  if (await converts(floorUsd)) return floorUsd;
  const steps = LADDER_USD.filter((usd) => usd > floorUsd);
  let low = 0;
  let high = steps.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (await converts(steps[middle])) high = middle;
    else low = middle + 1;
  }
  return steps[low] ?? null;
}

/** What to send for `usd` to convert, rounded up to two digits: the native coin also needs its gas reserve. */
export function minimumToSend(usd: number, priceUsd: number, network: OwnWalletNetwork, token: OwnWalletToken): number {
  const amount = usd / priceUsd + (token.address === null ? Number(formatEther(ethGasReserve(network))) : 0);
  const unit = 10 ** (Math.floor(Math.log10(amount)) - 1);
  return Number((Math.ceil(amount / unit - 1e-9) * unit).toPrecision(2));
}

export function formatMinimum(amount: number, symbol: string, language: Language): string {
  return `${new Intl.NumberFormat(LOCALES[language], { maximumFractionDigits: 8 }).format(amount)} ${symbol}`;
}
