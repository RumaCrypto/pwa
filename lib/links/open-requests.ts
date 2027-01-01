import type { Address } from "viem";
import { LINK_TTL_MS } from "./keys";
import type { DeviceStorage } from "./pending-send";

const key = (wallet: Address) => `ruma:open-requests:${wallet.toLowerCase()}`;

/** Saves that this wallet may have open links, so home only asks the server when there is something to ask. */
export function markOpenRequests(storage: DeviceStorage | null, wallet: Address, now: number): void {
  try {
    storage?.setItem(key(wallet), String(now + LINK_TTL_MS));
  } catch {
    // Without storage, home just doesn't show them.
  }
}

export function mayHaveOpenRequests(storage: DeviceStorage | null, wallet: Address, now: number): boolean {
  try {
    return now < Number(storage?.getItem(key(wallet)) ?? 0);
  } catch {
    return false;
  }
}

export function clearOpenRequests(storage: DeviceStorage | null, wallet: Address): void {
  try {
    storage?.removeItem(key(wallet));
  } catch {
    // It expires by itself.
  }
}
