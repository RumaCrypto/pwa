import type { DepositStorage } from "../deposits";
import { isTerminal, type DepositPhase } from "../status";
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
  phase: "signing" | "transfer_failed" | DepositPhase;
  transferTxHash?: string;
  receivedFormatted?: string;
  networkCostUsd?: string;
  completedAt?: Date;
}

type Stored = Omit<OwnWalletConversion, "createdAt" | "completedAt"> & { createdAt: string; completedAt?: string };

function serialise(c: OwnWalletConversion): Stored {
  return { ...c, createdAt: c.createdAt.toISOString(), completedAt: c.completedAt?.toISOString() };
}

function revive(s: Stored): OwnWalletConversion {
  const c: OwnWalletConversion = { ...s, createdAt: new Date(s.createdAt), completedAt: s.completedAt ? new Date(s.completedAt) : undefined };
  if (!c.completedAt) delete c.completedAt;
  return c;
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

const isActive = (c: OwnWalletConversion) => c.phase === "signing" || (c.phase !== "transfer_failed" && !isTerminal(c.phase));

/** The conversion of this token still in progress, if any. */
export function activeConversionFor(storage: DepositStorage, network: OwnWalletNetwork, symbol: string): OwnWalletConversion | undefined {
  return listConversions(storage).find((c) => c.network === network && c.symbol === symbol && isActive(c));
}
