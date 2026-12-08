"use client";

import { useCallback, useSyncExternalStore } from "react";
import { usePrivy } from "@privy-io/react-auth";
import { CONVERT_MODE, type ConvertMode } from "./config";

/** Where a user's choice in Settings lives; unset follows NEXT_PUBLIC_OWN_WALLET_CONVERT_MODE. */
export function convertModeKey(userId: string): string {
  return `ruma-own-wallet-convert-mode:${userId}`;
}
const CHANGED = "ruma-own-wallet-convert-mode-changed";

/** What was stored, or `fallback` when nothing valid was. */
export function convertModeStored(stored: string | null, fallback: ConvertMode = CONVERT_MODE): ConvertMode {
  return stored === "auto" || stored === "manual" ? stored : fallback;
}

function subscribe(onChange: () => void) {
  window.addEventListener(CHANGED, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGED, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/** The convert mode in effect for this user, and a setter for Settings. */
export function useConvertMode(): [ConvertMode, (mode: ConvertMode) => void] {
  const userId = usePrivy().user?.id;
  const mode = useSyncExternalStore(
    subscribe,
    () => convertModeStored(userId ? localStorage.getItem(convertModeKey(userId)) : null),
    () => CONVERT_MODE,
  );
  const setMode = useCallback(
    (next: ConvertMode) => {
      if (!userId) return;
      localStorage.setItem(convertModeKey(userId), next);
      window.dispatchEvent(new Event(CHANGED));
    },
    [userId],
  );
  return [mode, setMode];
}
