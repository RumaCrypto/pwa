"use client";

import { useCallback, useSyncExternalStore } from "react";
import { usePrivy } from "@privy-io/react-auth";
import { cardBackgroundFor, cardBackgroundKey, storedCardBackground, type CardBackgroundId } from "./card-backgrounds";

const CHANGED = "ruma-home-card-settings-changed";

function subscribe(onChange: () => void) {
  window.addEventListener(CHANGED, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGED, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function read(key: string | null): string | null {
  if (!key) return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** A string stored per Privy user on this device, and its setter (null removes it). */
function useUserValue(keyFor: (userId: string) => string): [string | null, (next: string | null) => void] {
  const userId = usePrivy().user?.id;
  const key = userId ? keyFor(userId) : null;
  const value = useSyncExternalStore(subscribe, () => read(key), () => null);
  const setValue = useCallback(
    (next: string | null) => {
      if (!key) return;
      try {
        if (next === null) localStorage.removeItem(key);
        else localStorage.setItem(key, next);
      } catch {
        // Private mode or full storage: nothing to keep.
      }
      window.dispatchEvent(new Event(CHANGED));
    },
    [key],
  );
  return [value, setValue];
}

/** The user's own card background (null = never picked) and the one to draw today. */
export function useCardBackground() {
  const [stored, setStored] = useUserValue(cardBackgroundKey);
  const choice = storedCardBackground(stored);
  return {
    choice,
    background: cardBackgroundFor(choice, new Date()),
    setChoice: (id: CardBackgroundId) => setStored(id),
  };
}

export function balanceHiddenKey(userId: string): string {
  return `ruma-balance-hidden:${userId}`;
}

export function useBalanceHidden(): [boolean, (hidden: boolean) => void] {
  const [stored, setStored] = useUserValue(balanceHiddenKey);
  return [stored === "1", (hidden) => setStored(hidden ? "1" : null)];
}
