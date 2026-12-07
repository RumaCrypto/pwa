"use client";

import { useCallback, useMemo } from "react";
import { useAccount, useClient, useLogout, useParaStatus } from "@getpara/react-sdk";
import type { Address } from "viem";
import { createTokenCache } from "@/lib/auth/token-cache";

export interface AuthUser {
  id: string;
  email?: string;
  /** The user's Para wallet on EVM chains; unset until Para has created it. */
  address?: Address;
}

export interface Auth {
  /** Para has restored (or ruled out) a saved session. */
  ready: boolean;
  authenticated: boolean;
  user: AuthUser | null;
  /** A session JWT for Ruma's API routes, or null when signed out or it could not be issued. */
  getAccessToken: () => Promise<string | null>;
  logout: () => Promise<void>;
}

// Module-level: every component asks for tokens, and they should share one.
let tokenCache: ReturnType<typeof createTokenCache> | null = null;

/** The signed-in Para user, in the shape the screens use. */
export function useAuth(): Auth {
  const para = useClient();
  const { isReady } = useParaStatus();
  const { embedded, isLoading } = useAccount();
  const { logoutAsync } = useLogout();

  const signedIn = embedded.isConnected && !embedded.isGuestMode;
  const userId = signedIn ? (embedded.userId ?? null) : null;
  const email = signedIn ? embedded.email : undefined;
  const wallet = signedIn ? (embedded.wallets ?? []).find((w) => w.type === "EVM" && !w.isExternal && w.address) : undefined;
  const address = wallet?.address as Address | undefined;

  const user = useMemo<AuthUser | null>(() => (userId ? { id: userId, email, address } : null), [userId, email, address]);

  const getAccessToken = useCallback(async () => {
    if (!para || !userId) return null;
    tokenCache ??= createTokenCache(async () => (await para.issueJwt()).token);
    try {
      return await tokenCache.get(userId);
    } catch (error) {
      console.error("Could not issue a Para session token", error instanceof Error ? error.message : "unknown");
      return null;
    }
  }, [para, userId]);

  const logout = useCallback(async () => {
    tokenCache?.clear();
    await logoutAsync();
  }, [logoutAsync]);

  return { ready: isReady && !isLoading, authenticated: Boolean(userId), user, getAccessToken, logout };
}
