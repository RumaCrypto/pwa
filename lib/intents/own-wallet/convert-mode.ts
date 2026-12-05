"use client";

import { useCallback, useSyncExternalStore } from "react";
import { CONVERT_MODE, type ConvertMode } from "./config";

/** The user's choice in Settings; unset follows NEXT_PUBLIC_OWN_WALLET_CONVERT_MODE. */
export const CONVERT_MODE_KEY = "ruma-own-wallet-convert-mode";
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
  const mode = useSyncExternalStore(
    subscribe,
    () => convertModeStored(localStorage.getItem(CONVERT_MODE_KEY)),
    () => CONVERT_MODE,
  );
  const setMode = useCallback((next: ConvertMode) => {
    localStorage.setItem(CONVERT_MODE_KEY, next);
    window.dispatchEvent(new Event(CHANGED));
  }, []);
  return [mode, setMode];
}
