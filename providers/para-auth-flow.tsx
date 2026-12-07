"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAuthenticateWithEmailOrPhone, useClient } from "@getpara/react-sdk";

const POPUP_NAME = "ParaPortal";
const POPUP_FEATURES = "popup,width=420,height=640";

interface ParaAuthFlow {
  /** Signs in or signs up with an email. Resolves when the session and wallet are ready. */
  startEmail: (email: string) => Promise<void>;
  /** Cancels a sign-in in progress and closes Para's window. */
  cancel: () => Promise<void>;
  pending: boolean;
  /** Set when the browser blocked Para's window; reopen it from a click. */
  blockedUrl: string | null;
  reopen: () => void;
}

const ParaAuthFlowContext = createContext<ParaAuthFlow | null>(null);

/**
 * Runs Para's email sign-in. It lives in the provider tree, not on the login
 * page, because the call waits for the user to finish on Para's hosted page
 * and is interrupted if the component running it unmounts.
 *
 * Para collects the email code (and, if the Developer Portal asks for one, a
 * password or PIN) on its own pages, which it publishes as URLs on the auth
 * state; this opens them in a popup. The popup is opened blank in the click
 * itself, since a window opened later, after a network round trip, is
 * blocked by most mobile browsers.
 */
export function ParaAuthFlowProvider({ children }: { children: ReactNode }) {
  const para = useClient();
  const { authenticateWithEmailOrPhoneAsync, isPending } = useAuthenticateWithEmailOrPhone();
  const popupRef = useRef<Window | null>(null);
  const lastUrlRef = useRef<string | null>(null);
  const canceledRef = useRef(false);
  const [blockedUrl, setBlockedUrl] = useState<string | null>(null);

  const openPortal = useCallback((url: string) => {
    const current = popupRef.current;
    if (current && !current.closed) {
      current.location.href = url;
      current.focus();
      setBlockedUrl(null);
      return;
    }
    // Not `noopener`: Para's page closes itself when done, which needs the opener.
    popupRef.current = window.open(url, POPUP_NAME, POPUP_FEATURES);
    setBlockedUrl(popupRef.current ? null : url);
  }, []);

  useEffect(() => {
    if (!para) return;
    const unsubscribe = para.onStatePhaseChange(({ authStateInfo }) => {
      // The code page comes first; a new account may then get a credential page
      // without a phase change, so every snapshot is checked.
      const url = authStateInfo.verificationUrl ?? authStateInfo.passwordUrl ?? authStateInfo.pinUrl ?? authStateInfo.passkeyUrl;
      if (!url || url === lastUrlRef.current) return;
      lastUrlRef.current = url;
      openPortal(url);
    });
    return () => {
      unsubscribe();
      lastUrlRef.current = null;
    };
  }, [para, openPortal]);

  const closeBlankPopup = () => {
    const popup = popupRef.current;
    try {
      // Only the placeholder: Para's own page may still be sending key shares.
      if (popup && !popup.closed && popup.location.href === "about:blank") popup.close();
    } catch {
      // Cross-origin: it already shows Para's page, so leave it to close itself.
    }
  };

  const startEmail = useCallback(
    async (email: string) => {
      canceledRef.current = false;
      lastUrlRef.current = null;
      setBlockedUrl(null);
      popupRef.current = window.open("about:blank", POPUP_NAME, POPUP_FEATURES);
      try {
        await authenticateWithEmailOrPhoneAsync({
          auth: { email },
          sessionPollingCallbacks: { isCanceled: () => canceledRef.current },
        });
      } finally {
        closeBlankPopup();
        setBlockedUrl(null);
      }
    },
    [authenticateWithEmailOrPhoneAsync],
  );

  const cancel = useCallback(async () => {
    canceledRef.current = true;
    popupRef.current?.close();
    popupRef.current = null;
    setBlockedUrl(null);
    await para?.cancelAuthFlow();
  }, [para]);

  const reopen = useCallback(() => {
    if (blockedUrl) openPortal(blockedUrl);
  }, [blockedUrl, openPortal]);

  const value = useMemo(
    () => ({ startEmail, cancel, pending: isPending, blockedUrl, reopen }),
    [startEmail, cancel, isPending, blockedUrl, reopen],
  );
  return <ParaAuthFlowContext.Provider value={value}>{children}</ParaAuthFlowContext.Provider>;
}

export function useParaAuthFlow(): ParaAuthFlow {
  const flow = useContext(ParaAuthFlowContext);
  if (!flow) throw new Error("useParaAuthFlow must be used inside ParaProvider");
  return flow;
}
