import type { Address } from "viem";
import type { TranslationKey } from "@/lib/i18n/translations";
import type { DepositStorage } from "../deposits";
import { IntentsApiError } from "../api";
import { errorKey, withdrawErrorKey } from "../errors";
import { isMissingGas, isUserRejection } from "../withdraw-execution";
import type { WithdrawQuote, WithdrawQuoteRequest } from "../quote";
import { WithdrawError } from "../withdraw-errors";
import { spendableAmount, type OwnWalletBalance } from "./balances";
import type { OwnWalletNetwork } from "./config";
import { activeConversionFor, updateConversion, type OwnWalletConversion } from "./conversions";
import { executeConversion, type ConversionDeps } from "./execute";
import { gasShortfall, holdBackGas } from "./gas-hold-back";
import { buildConversionQuoteRequest } from "./quote";

export interface RunConversionDeps {
  storage: DepositStorage;
  now: () => Date;
  owner: Address;
  /** Aurora's id for the token, from `classifyBalance`. */
  assetId: string;
  quote: (request: WithdrawQuoteRequest) => Promise<WithdrawQuote>;
  /** The wallet's half of `ConversionDeps`, plus the serialized network cost it charged. */
  signer: () => Promise<Omit<ConversionDeps, "storage" | "now"> & { networkCost: () => string | undefined }>;
  execute?: typeof executeConversion;
}

/**
 * Quotes and sends a balance to Aurora. An active conversion of the token is
 * returned as is (also when `executeConversion` says "busy"). When the token
 * pays its own gas and the full balance leaves none for it, retries once with
 * that gas (plus 20%) kept back.
 */
export async function runConversion(balance: OwnWalletBalance, deps: RunConversionDeps): Promise<OwnWalletConversion> {
  const active = () => activeConversionFor(deps.storage, balance.network, balance.token.symbol, deps.now());
  const existing = active();
  if (existing) return existing;

  const execute = deps.execute ?? executeConversion;
  const signer = await deps.signer();
  let amount = spendableAmount(balance);
  for (let attempt = 0; ; attempt++) {
    if (amount <= 0n) throw new WithdrawError("balance");
    const request = buildConversionQuoteRequest({ assetId: deps.assetId, amount, owner: deps.owner, dry: false, now: deps.now() });
    const quote = await deps.quote(request);
    let conversion: OwnWalletConversion;
    try {
      conversion = await execute({ balance, quote, request }, { ...signer, storage: deps.storage, now: deps.now });
    } catch (err) {
      const short = gasShortfall(err);
      if (short !== null && attempt === 0) {
        amount = holdBackGas(amount, short);
        continue;
      }
      if (err instanceof WithdrawError && err.code === "busy") {
        const current = active();
        if (current) return current;
      }
      throw err;
    }
    // The funds left: recording the cost must not turn this into a failure.
    try {
      const networkCost = signer.networkCost();
      if (networkCost) return updateConversion(deps.storage, conversion.depositAddress, { networkCost }) ?? conversion;
    } catch (err) {
      console.error("Could not record the conversion's network cost", err);
    }
    return conversion;
  }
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
