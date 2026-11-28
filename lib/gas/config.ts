/** How much ETH the gas drip sends and how often (issue #33). All amounts are env-tunable. */
export interface DripConfig {
  /** Value of one top-up, in US cents, converted to ETH at the current price. */
  amountUsdCents: bigint;
  /** Floor below which a wallet gets topped up; gas spikes can raise it (see `minBalanceWei`). */
  minBalanceWei: bigint;
  maxPerUserPerDay: number;
  /** Budget for all users together, in US cents. */
  maxUsdCentsPerDay: bigint;
}

const DEFAULTS: DripConfig = {
  amountUsdCents: 10n,
  minBalanceWei: 30_000_000_000_000n, // 0.00003 ETH
  maxPerUserPerDay: 3,
  maxUsdCentsPerDay: 1000n,
};

function positiveBigInt(raw: string | undefined, fallback: bigint): bigint {
  const value = raw?.trim();
  if (!value || !/^\d+$/.test(value)) return fallback;
  const parsed = BigInt(value);
  return parsed > 0n ? parsed : fallback;
}

function positiveInt(raw: string | undefined, fallback: number): number {
  const parsed = Number(raw?.trim());
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function readDripConfig(env: Record<string, string | undefined> = process.env): DripConfig {
  return {
    amountUsdCents: positiveBigInt(env.GAS_DRIP_AMOUNT_USD_CENTS, DEFAULTS.amountUsdCents),
    minBalanceWei: positiveBigInt(env.GAS_DRIP_MIN_BALANCE_WEI, DEFAULTS.minBalanceWei),
    maxPerUserPerDay: positiveInt(env.GAS_DRIP_MAX_PER_USER_PER_DAY, DEFAULTS.maxPerUserPerDay),
    maxUsdCentsPerDay: positiveBigInt(env.GAS_DRIP_MAX_USD_CENTS_PER_DAY, DEFAULTS.maxUsdCentsPerDay),
  };
}
