import type { DepositStorage } from "../deposits";
import { isTerminal, phaseFor, type DepositPhase, type IntentStatus } from "../status";
import type { OwnWalletNetwork } from "./config";

const CONVERSIONS_KEY = "ruma-own-wallet-conversions";

export interface OwnWalletConversion {
  depositAddress: string;
  network: OwnWalletNetwork;
  symbol: string;
  amountFormatted: string;
  /** Aurora's estimate at quote time; `receivedFormatted` is what landed. */
  amountOutFormatted: string;
  createdAt: Date;
  /** The quote's deadline: past it Aurora refunds a transfer that never went out. */
  deadline: Date;
  phase: "signing" | "transfer_failed" | DepositPhase;
  transferTxHash?: string;
  receivedFormatted?: string;
  /** Serialized `NetworkCost` of the transfer, for the done screen. */
  networkCost?: string;
  completedAt?: Date;
  /** When the network (or the bundler) accepted the transfer; may come before its tx hash. */
  sentAt?: Date;
  /** Aurora's estimate of how long the conversion takes, from the quote. */
  timeEstimateSec?: number;
}

type Stored = Omit<OwnWalletConversion, "createdAt" | "deadline" | "completedAt" | "sentAt"> & {
  createdAt: string;
  deadline: string;
  completedAt?: string;
  sentAt?: string;
};

function serialise(c: OwnWalletConversion): Stored {
  return {
    ...c,
    createdAt: c.createdAt.toISOString(),
    deadline: c.deadline.toISOString(),
    completedAt: c.completedAt?.toISOString(),
    sentAt: c.sentAt?.toISOString(),
  };
}

function revive(s: Stored): OwnWalletConversion {
  const c: OwnWalletConversion = {
    ...s,
    createdAt: new Date(s.createdAt),
    deadline: new Date(s.deadline),
    completedAt: s.completedAt ? new Date(s.completedAt) : undefined,
    sentAt: s.sentAt ? new Date(s.sentAt) : undefined,
  };
  if (!c.completedAt) delete c.completedAt;
  if (!c.sentAt) delete c.sentAt;
  return c;
}

const CHANGED_EVENT = "ruma:conversions";

/** Calls `listener` when this tab saves a conversion; returns the unsubscribe. */
export function onConversionsChanged(listener: () => void): () => void {
  window.addEventListener(CHANGED_EVENT, listener);
  return () => window.removeEventListener(CHANGED_EVENT, listener);
}

function readAll(storage: DepositStorage): Record<string, Stored> {
  try {
    const parsed = JSON.parse(storage.getItem(CONVERSIONS_KEY) ?? "{}");
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function saveConversion(storage: DepositStorage, conversion: OwnWalletConversion): void {
  const all = readAll(storage);
  all[conversion.depositAddress] = serialise(conversion);
  storage.setItem(CONVERSIONS_KEY, JSON.stringify(all));
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHANGED_EVENT));
}

export function getConversion(storage: DepositStorage, depositAddress: string): OwnWalletConversion | undefined {
  const stored = readAll(storage)[depositAddress];
  return stored ? revive(stored) : undefined;
}

export function updateConversion(
  storage: DepositStorage,
  depositAddress: string,
  patch: Partial<OwnWalletConversion>,
): OwnWalletConversion | undefined {
  const current = getConversion(storage, depositAddress);
  if (!current) return undefined;
  const updated = { ...current, ...patch };
  saveConversion(storage, updated);
  return updated;
}

/** Most recent first. */
export function listConversions(storage: DepositStorage): OwnWalletConversion[] {
  return Object.values(readAll(storage))
    .map(revive)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

export function isConversionSettled(phase: OwnWalletConversion["phase"]): boolean {
  return phase === "transfer_failed" || (phase !== "signing" && isTerminal(phase));
}

/** Open and possibly sent: worth asking Aurora about. */
export function needsRefresh(c: OwnWalletConversion): boolean {
  return !isConversionSettled(c.phase) && Boolean(c.transferTxHash || c.sentAt || c.phase !== "signing");
}

/** Still "signing" with no tx hash past its deadline: nothing confirmed it left, and it no longer blocks a retry. */
export function isLapsedSigning(c: Pick<OwnWalletConversion, "phase" | "transferTxHash" | "deadline">, now: Date): boolean {
  return c.phase === "signing" && !c.transferTxHash && now.getTime() > c.deadline.getTime();
}

/**
 * The conversion of this token still in progress, if any. One that never got a
 * tx hash is abandoned past its deadline (closed tab, unknown error), so it
 * stops blocking; with a hash the tracker resolves it.
 */
export function activeConversionFor(
  storage: DepositStorage,
  network: OwnWalletNetwork,
  symbol: string,
  now: Date,
): OwnWalletConversion | undefined {
  return listConversions(storage).find(
    (c) =>
      c.network === network &&
      c.symbol === symbol &&
      !isConversionSettled(c.phase) &&
      (c.transferTxHash || now.getTime() <= c.deadline.getTime()),
  );
}

/**
 * Aurora says PENDING_DEPOSIT before it sees a transfer, so a record still
 * "signing" stays so until Aurora sees the deposit; "transfer_failed" is final.
 */
export function conversionPhaseFor(stored: OwnWalletConversion["phase"], status: IntentStatus): OwnWalletConversion["phase"] {
  if (stored === "transfer_failed") return "transfer_failed";
  if (stored === "signing" && status === "PENDING_DEPOSIT") return "signing";
  return phaseFor(status);
}

const LEFTOVERS_KEY = "ruma-own-wallet-leftovers";

const leftoverKey = (owner: string, network: OwnWalletNetwork, symbol: string) => `${owner.toLowerCase()}:${network}:${symbol}`;

function readLeftovers(storage: DepositStorage): Record<string, string> {
  try {
    const parsed = JSON.parse(storage.getItem(LEFTOVERS_KEY) ?? "{}");
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** What a conversion or return left behind (gas reserve, hold-back), so home does not list it as a deposit. */
export function recordLeftover(storage: DepositStorage, owner: string, network: OwnWalletNetwork, symbol: string, amount: bigint): void {
  const all = readLeftovers(storage);
  all[leftoverKey(owner, network, symbol)] = amount.toString();
  storage.setItem(LEFTOVERS_KEY, JSON.stringify(all));
}

/** The leftover to record: the read after the send, capped by what was there less what left (a stale read). */
export function leftoverAfter(readAfter: bigint, preSend: bigint, sent: bigint): bigint {
  const cap = preSend > sent ? preSend - sent : 0n;
  return readAfter < cap ? readAfter : cap;
}

/** True while a balance is no more than what our own send left; a new deposit above it is not. */
export function isLeftover(storage: DepositStorage, owner: string, balance: { network: OwnWalletNetwork; token: { symbol: string }; amount: bigint }): boolean {
  const raw = readLeftovers(storage)[leftoverKey(owner, balance.network, balance.token.symbol)];
  if (raw === undefined || !/^\d+$/.test(raw)) return false;
  return balance.amount <= BigInt(raw);
}

/**
 * Applies a status Aurora answered to the record as it is now, not as it was
 * when the fetch began: the conversion may still be running in this tab.
 */
export function applyStatus(
  storage: DepositStorage,
  depositAddress: string,
  result: { status: IntentStatus; receivedFormatted?: string },
  now: Date = new Date(),
): OwnWalletConversion["phase"] | undefined {
  const current = getConversion(storage, depositAddress);
  if (!current) return undefined;
  const phase = conversionPhaseFor(current.phase, result.status);
  updateConversion(storage, depositAddress, {
    phase,
    receivedFormatted: result.receivedFormatted,
    ...(phase === "completed" ? { completedAt: now } : {}),
  });
  return phase;
}
