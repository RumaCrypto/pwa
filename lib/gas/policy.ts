import type { DripConfig } from "./config";

/** The heaviest transaction the app sends: p2p.me's `placeOrder` uses ~1.5–2.1M gas. */
export const MAX_TX_GAS = 2_500_000n;
/** Headroom over an estimate, for fee movement between the check and the send. */
export const CLIENT_GAS_MARGIN = 2n;

const max = (a: bigint, b: bigint) => (a > b ? a : b);

/** `ethUsdPrice` uses Chainlink's 8 decimals; rounds down. */
export function usdCentsToWei(cents: bigint, ethUsdPrice: bigint): bigint {
  return (cents * 10n ** 24n) / ethUsdPrice;
}

/** Below this a wallet gets topped up: the configured floor, or enough for the heaviest transaction at today's fee. */
export function minBalanceWei(config: DripConfig, maxFeePerGas: bigint): bigint {
  return max(config.minBalanceWei, MAX_TX_GAS * maxFeePerGas * CLIENT_GAS_MARGIN);
}

/** What a wallet needs to send one transaction of `gas`, with headroom. */
export function requiredBalanceWei(gas: bigint, maxFeePerGas: bigint): bigint {
  return gas * maxFeePerGas * CLIENT_GAS_MARGIN;
}

export type TopUpDecision =
  | { send: true; amountWei: bigint }
  | { send: false; reason: "balance_ok" | "user_daily_cap" | "global_daily_cap" };

export function decideTopUp(input: {
  balanceWei: bigint;
  maxFeePerGas: bigint;
  ethUsdPrice: bigint;
  userSendsToday: number;
  globalWeiToday: bigint;
  config: DripConfig;
}): TopUpDecision {
  const { balanceWei, maxFeePerGas, ethUsdPrice, userSendsToday, globalWeiToday, config } = input;
  const threshold = minBalanceWei(config, maxFeePerGas);
  if (balanceWei >= threshold) return { send: false, reason: "balance_ok" };
  if (userSendsToday >= config.maxPerUserPerDay) return { send: false, reason: "user_daily_cap" };

  // Normally exactly the configured US$ amount; more only when a gas spike needs it to clear the threshold.
  const amountWei = max(usdCentsToWei(config.amountUsdCents, ethUsdPrice), threshold - balanceWei);
  if (globalWeiToday + amountWei > usdCentsToWei(config.maxUsdCentsPerDay, ethUsdPrice)) {
    return { send: false, reason: "global_daily_cap" };
  }
  return { send: true, amountWei };
}
