import { isAddress, type Address } from "viem";
import type { FeeConfig } from "@p2pdotme/sdk/orders";
import { FLAGS } from "@/lib/flags";
import { parseAmount } from "@/lib/intents/quote";
import { fromMinor, type Money } from "@/lib/money/money";

/** A typo in the env (e.g. "500" for "50") must not charge more than 2%. */
const MAX_BPS = 200;
/** $5, in cents. */
const MAX_MIN_CENTS = 500n;
/** The minimum never takes more than 2% of the amount. */
const MIN_FEE_CAP_BPS = 200n;
const DEFAULT_BPS = 25;
const DEFAULT_MIN_USD = "0.10";

export interface RampFee {
  enabled: boolean;
  /** Basis points: 25 = 0.25%. */
  bps: number;
  minCents: bigint;
  treasury: Address | null;
}

const OFF: RampFee = { enabled: false, bps: 0, minCents: 0n, treasury: null };

/**
 * Ruma's fee on buying, selling and paying through p2p.me. Off unless enabled
 * with a valid treasury and sane numbers; needs Pimlico, which batches it.
 */
export function readRampFee(env: { enabled?: string; bps?: string; minUsd?: string; treasury?: string; pimlico?: boolean }): RampFee {
  if (env.enabled !== "true") return OFF;

  const off = (why: string) => {
    console.warn(`Ruma's ramp fee is enabled but ${why}; charging none.`);
    return OFF;
  };
  if (!env.pimlico) return off("Pimlico is off");

  const treasury = env.treasury?.trim();
  if (!treasury || !isAddress(treasury)) return off("NEXT_PUBLIC_RUMA_TREASURY_ADDRESS is not a valid address");

  const rawBps = env.bps?.trim() || String(DEFAULT_BPS);
  const bps = /^\d+$/.test(rawBps) ? Number(rawBps) : NaN;
  if (!(bps >= 1 && bps <= MAX_BPS)) return off(`NEXT_PUBLIC_RAMP_FEE_BPS must be a whole number from 1 to ${MAX_BPS}`);

  const minCents = parseAmount(env.minUsd?.trim() || DEFAULT_MIN_USD, 2);
  if (minCents === null || minCents > MAX_MIN_CENTS) return off("NEXT_PUBLIC_RAMP_FEE_MIN_USD must be above 0 and at most 5");

  return { enabled: true, bps, minCents, treasury };
}

// Each variable is spelled out so Next inlines it into the client bundle.
export const RAMP_FEE = readRampFee({
  enabled: process.env.NEXT_PUBLIC_RAMP_FEE_ENABLED,
  bps: process.env.NEXT_PUBLIC_RAMP_FEE_BPS,
  minUsd: process.env.NEXT_PUBLIC_RAMP_FEE_MIN_USD,
  treasury: process.env.NEXT_PUBLIC_RUMA_TREASURY_ADDRESS,
  pimlico: FLAGS.gasPimlico,
});

/** From this amount on, the rate alone sets the fee; below it, the fee is at most the minimum. */
export const rateOnlyFrom = (fee: RampFee = RAMP_FEE): Money => fromMinor((fee.minCents * 10_000n) / BigInt(fee.bps), "USD");

/**
 * The fee on `amount` (in cents), rounded up to the cent, never under the
 * minimum (capped at MIN_FEE_CAP_BPS) unless `waiveMinimum` (see waivesMinimum).
 */
export function rampFeeOn(amount: Money, fee: RampFee = RAMP_FEE, opts: { waiveMinimum?: boolean } = {}): Money {
  if (!fee.enabled || amount.amount <= 0n) return fromMinor(0n, amount.currency);
  const rated = (amount.amount * BigInt(fee.bps) + 9_999n) / 10_000n;
  const cap = (amount.amount * MIN_FEE_CAP_BPS) / 10_000n;
  const minimum = cap < fee.minCents ? cap : fee.minCents;
  const floor = opts.waiveMinimum ? 0n : minimum;
  return fromMinor(rated > floor ? rated : floor, amount.currency);
}

export type OrderKind = "buy" | "sell" | "pay";

const FIXED_FEE = { buy: "smallOrderFixedFeeBuy", sell: "smallOrderFixedFeeSell", pay: "smallOrderFixedFeePay" } as const;

/**
 * Whether Ruma drops its minimum on an order: when p2p.me already bills its
 * fixed small-order fee on it. Unread config (null) keeps the minimum.
 */
export function waivesMinimum(amount: Money, kind: OrderKind, fees: FeeConfig | null): boolean {
  if (!fees || amount.amount <= 0n) return false;
  return toUsdcUnits(amount) <= fees.smallOrderThreshold && fees[FIXED_FEE[kind]] > 0n;
}

/** Cents to USDC's 6-decimal units. */
export function toUsdcUnits(money: Money): bigint {
  return money.amount * 10_000n;
}

/** What to charge on chain for a quoted fee, or null when there is none to charge. */
export function feeCharge(fee: Money, config: RampFee = RAMP_FEE): { amount: bigint; treasury: Address } | null {
  if (!config.enabled || !config.treasury || fee.amount <= 0n) return null;
  return { amount: toUsdcUnits(fee), treasury: config.treasury };
}

/** A stored sell order's fee at payout; none for orders quoted before the fee went on chain. */
export function payoutFee(quote: { fee: Money; feeOnChain?: boolean }, config: RampFee = RAMP_FEE) {
  return quote.feeOnChain ? feeCharge(quote.fee, config) : null;
}
