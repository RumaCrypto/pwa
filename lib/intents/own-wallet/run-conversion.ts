import type { Address } from "viem";
import { describeCauses } from "@/lib/gas/gas-error";
import type { TranslationKey } from "@/lib/i18n/translations";
import type { DepositStorage } from "../deposits";
import { IntentsApiError } from "../api";
import { errorKey, withdrawErrorKey } from "../errors";
import { isMissingGas, isUserRejection } from "../withdraw-execution";
import { QUOTE_DRIFT_BPS, WITHDRAW_SLIPPAGE_BPS, quoteStillHolds, type WithdrawEstimate, type WithdrawQuote, type WithdrawQuoteRequest } from "../quote";
import { WithdrawError } from "../withdraw-errors";
import { CONVERSION_FEE_MARGIN_BPS, spendableAmount, type OwnWalletBalance } from "./balances";
import type { OwnWalletNetwork, OwnWalletToken } from "./config";
import { activeConversionFor, leftoverAfter, recordLeftover, updateConversion, type OwnWalletConversion } from "./conversions";
import { executeConversion, type ConversionDeps, type ConversionProgress } from "./execute";
import { GAS_RETRIES, gasShortfall, gasWithMargin, holdBackGas, sendsWholeBalance } from "./gas-hold-back";
import { buildConversionQuoteRequest } from "./quote";

export { CONVERSION_FEE_MARGIN_BPS };

/** The quote pays too little: under the floor, or under the estimate the user saw. Nothing was signed. */
export class ConversionPriceRefused extends Error {
  constructor(readonly reason: "floor" | "moved") {
    super(`Conversion quote refused: ${reason}`);
    this.name = "ConversionPriceRefused";
  }
}

/** The estimate the user read before confirming, and the amount it was for. */
export interface ShownEstimate {
  amount: bigint;
  estimate: Pick<WithdrawEstimate, "minAmountOut">;
}

/** Least USDC (6 decimals) a quote for `amountIn` may guarantee: its value less slippage and the fee margin. Stablecoins count at $1. */
export function conversionFloor(amountIn: bigint, token: OwnWalletToken, priceUsd: number): bigint | null {
  const price = token.address === null ? priceUsd : 1;
  if (!Number.isFinite(price) || price <= 0) return null;
  const value = (amountIn * BigInt(Math.round(price * 1e6))) / 10n ** BigInt(token.decimals);
  return (value * (10_000n - BigInt(WITHDRAW_SLIPPAGE_BPS) - CONVERSION_FEE_MARGIN_BPS)) / 10_000n;
}

/** A stablecoin amount in USDC's 6 decimals (18 on BNB Smart Chain). */
const inUsdcUnits = (amount: bigint, token: OwnWalletToken) => (amount * 10n ** 6n) / 10n ** BigInt(token.decimals);

/**
 * Why a quote must not be signed, or null. Against `shown`, what Aurora keeps
 * (amount in less the minimum out) may not exceed what the user saw it keep,
 * plus QUOTE_DRIFT_BPS of the amount. Its fee is mostly fixed, so a gas
 * hold-back that lowers the amount must not scale the shown minimum down.
 * Both sides are compared in USDC's unit; ETH, not worth $1, is scaled instead.
 */
export function quoteRefusal(quote: WithdrawQuote, token: OwnWalletToken, priceUsd: number, shown?: ShownEstimate): "floor" | "moved" | null {
  const amountIn = BigInt(quote.amountIn);
  const floor = conversionFloor(amountIn, token, priceUsd);
  if (floor === null || BigInt(quote.minAmountOut) < floor) return "floor";
  if (shown && shown.amount > 0n) {
    if (token.address === null) {
      // ETH: wei in, USDC out, so scale the shown minimum to the amount. It never holds back gas.
      const minAmountOut = (BigInt(shown.estimate.minAmountOut) * amountIn) / shown.amount;
      if (!quoteStillHolds({ ...quote, minAmountOut: minAmountOut.toString() }, quote)) return "moved";
    } else {
      const sent = inUsdcUnits(amountIn, token);
      const shownSent = inUsdcUnits(shown.amount, token);
      const shownKept = shownSent - BigInt(shown.estimate.minAmountOut);
      // More than shown (more arrived) may keep proportionally more: slippage scales with the amount.
      const allowed = (sent > shownSent && shownSent > 0n ? (shownKept * sent) / shownSent : shownKept) + (sent * QUOTE_DRIFT_BPS) / 10_000n;
      if (sent - BigInt(quote.minAmountOut) > allowed) return "moved";
    }
  }
  return null;
}

export interface RunConversionDeps {
  storage: DepositStorage;
  now: () => Date;
  owner: Address;
  /** Aurora's id for the token, from `classifyBalance`. */
  assetId: string;
  /** Aurora's USD price for the token, from `classifyBalance`. */
  priceUsd: number;
  /** Manual mode: what the user read; the quote must still hold it. */
  shown?: ShownEstimate;
  quote: (request: WithdrawQuoteRequest) => Promise<WithdrawQuote>;
  /**
   * The wallet's half of `ConversionDeps`, plus the serialized network cost it charged
   * and, for a token paying its own gas, what a transfer of it costs in gas (0 when free).
   */
  signer: () => Promise<Omit<ConversionDeps, "storage" | "now"> & { networkCost: () => string | undefined; gasCost?: () => Promise<bigint> }>;
  execute?: typeof executeConversion;
  onProgress?: (progress: ConversionProgress) => void;
}

/**
 * Quotes and sends a balance to Aurora. An active conversion of the token is
 * returned as is (also when `executeConversion` says "busy"). When the token
 * pays its own gas and the full balance leaves none for it, retries with that
 * gas kept back (see holdBackGas). A quote under the floor is never signed.
 */
export async function runConversion(balance: OwnWalletBalance, deps: RunConversionDeps): Promise<OwnWalletConversion> {
  const active = () => activeConversionFor(deps.storage, balance.network, balance.token.symbol, deps.now());
  const existing = active();
  if (existing) return existing;

  const execute = deps.execute ?? executeConversion;
  const signer = await deps.signer();
  // A sponsored token must send exactly its on-chain balance (the proxy checks).
  const onChain = sendsWholeBalance(balance.token) ? await signer.readBalance() : null;
  // What was there before sending: caps the leftover if the read after it is stale.
  const preSend = onChain ?? balance.amount;
  const full = onChain ?? spendableAmount(balance);
  let amount = full;
  // The gas shortfall that lowered `amount`, kept as the cause if nothing is left to send.
  let shortfall: unknown;
  const holdBack = (cost: bigint) => {
    amount = full - gasWithMargin(cost);
  };
  // Priced before quoting, so the first send already leaves its gas; the retry below is the backstop.
  if (onChain === null && signer.gasCost) {
    deps.onProgress?.({ step: "pricing" });
    try {
      const cost = await signer.gasCost();
      if (cost > 0n) holdBack(cost);
    } catch (err) {
      const short = gasShortfall(err);
      if (short !== null) {
        holdBack(short);
        shortfall = err;
      } else {
        console.warn("Could not price the conversion's gas; holding it back after a first try", err);
      }
    }
  }
  for (let attempt = 0; ; attempt++) {
    if (amount <= 0n) {
      if (shortfall !== undefined) console.error(`Nothing left to convert after holding back the gas\n${describeCauses(shortfall)}`, shortfall);
      throw new WithdrawError("balance", undefined, shortfall === undefined ? undefined : { cause: shortfall });
    }
    deps.onProgress?.({ step: "quoting" });
    const request = buildConversionQuoteRequest({ assetId: deps.assetId, amount, owner: deps.owner, dry: false, now: deps.now() });
    const quote = await deps.quote(request);
    const refusal = quoteRefusal(quote, balance.token, deps.priceUsd, deps.shown);
    if (refusal) throw new ConversionPriceRefused(refusal);
    let conversion: OwnWalletConversion;
    try {
      conversion = await execute({ balance, quote, request }, { ...signer, storage: deps.storage, now: deps.now, onProgress: deps.onProgress });
    } catch (err) {
      const short = gasShortfall(err);
      if (short !== null && attempt < GAS_RETRIES) {
        // From the full amount: the new shortfall replaces the last one, it does not add to it.
        amount = holdBackGas(full, short, attempt);
        console.warn(`Conversion left too little for its gas; retrying with ${full - amount} units held back`);
        shortfall = err;
        continue;
      }
      if (short !== null) console.error(`Conversion still short of gas after holding it back\n${describeCauses(err)}`, err);
      if (err instanceof WithdrawError && err.code === "busy") {
        const current = active();
        if (current) return current;
      }
      throw err;
    }
    // The funds left: what stayed (reserve, hold-back) is ours, not a new deposit. Never fails the conversion.
    try {
      const left = leftoverAfter(await signer.readBalance(), preSend, amount);
      recordLeftover(deps.storage, deps.owner, balance.network, balance.token.symbol, left);
    } catch (err) {
      console.error("Could not record the conversion's leftover", err);
    }
    try {
      const networkCost = signer.networkCost();
      if (networkCost) return updateConversion(deps.storage, conversion.depositAddress, { networkCost }) ?? conversion;
    } catch (err) {
      console.error("Could not record the conversion's network cost", err);
    }
    return conversion;
  }
}

let walletQueue: Promise<unknown> = Promise.resolve();

/**
 * Runs wallet sends one at a time app-wide: parallel ones would race on the
 * account nonce and on the shared provider's chain switch.
 */
export function oneAtATime<T>(run: () => Promise<T>): Promise<T> {
  const next = walletQueue.then(run);
  walletQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

const inFlight = new Map<string, Promise<OwnWalletConversion>>();

/** Callers starting the same key at once (strict mode, banner and screen) share one run. */
export function startOnce(key: string, run: () => Promise<OwnWalletConversion>): Promise<OwnWalletConversion> {
  const current = inFlight.get(key);
  if (current) return current;
  const started = run().finally(() => inFlight.delete(key));
  inFlight.set(key, started);
  return started;
}

const autoTried = new Set<string>();

/** True the first time per app session for a balance: auto mode never retries on its own. */
export function claimAutoAttempt(balance: OwnWalletBalance): boolean {
  const key = `${balance.network}:${balance.token.symbol}:${balance.amount}`;
  if (autoTried.has(key)) return false;
  autoTried.add(key);
  return true;
}

export function wasAutoAttempted(balance: OwnWalletBalance): boolean {
  return autoTried.has(`${balance.network}:${balance.token.symbol}:${balance.amount}`);
}

/** Test-only reset of the module state above. */
export function resetConversionState(): void {
  walletQueue = Promise.resolve();
  inFlight.clear();
  autoTried.clear();
}

/** Balances of `network` that are new or grew since `baseline` was read. */
export function arrivals(baseline: readonly OwnWalletBalance[], current: readonly OwnWalletBalance[], network: OwnWalletNetwork): OwnWalletBalance[] {
  return current.filter((b) => {
    if (b.network !== network) return false;
    const before = baseline.find((p) => p.network === network && p.token.symbol === b.token.symbol)?.amount ?? 0n;
    return b.amount > before;
  });
}

/**
 * Copy for a failed conversion or return; the Base withdrawal copy names Base
 * and USDC, so those get their own. Null when the caller picks the copy.
 */
export function ownWalletErrorKey(err: unknown): TranslationKey | null {
  if (err instanceof ConversionPriceRefused) return err.reason === "moved" ? "intents.own.errors.priceMoved" : "intents.own.errors.priceFloor";
  if (err instanceof WithdrawError) {
    if (err.code === "gas") return "intents.own.errors.gas";
    if (err.code === "balance") return "intents.own.errors.balance";
    if (err.code === "reverted") return "intents.own.errors.reverted";
    return withdrawErrorKey(err);
  }
  if (err instanceof IntentsApiError) return errorKey(err);
  if (isUserRejection(err)) return "withdrawFlow.errors.rejected";
  if (isMissingGas(err)) return "intents.own.errors.gas";
  return null;
}
