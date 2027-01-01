"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePrivy } from "@privy-io/react-auth";
import type { Address } from "viem";
import { base } from "viem/chains";

import { useAutoRefresh } from "@/hooks/use-auto-refresh";
import { useNow } from "@/hooks/use-now";
import { useP2pWalletClient } from "@/hooks/use-p2p-wallet-client";
import { useUsdcBalance } from "@/hooks/use-usdc-balance";
import { networkCostField } from "@/lib/gas/operating-costs";
import { receiptFor } from "@/lib/receipt/receipt";
import { saveReceipt } from "@/lib/receipt/store";
import { useUsername } from "@/lib/settings/use-username";
import { USDC_ADDRESS_BASE } from "@/lib/usdc";
import { baseClient } from "@/lib/viem";
import { baseLinkChain } from "./chain";
import { createLinkApi, openingRead } from "./client";
import { createLinkSession, type SessionDeps } from "./link-session";
import { deviceStorage } from "./pending-send";
import { linkScreen } from "./screen-state";
import { sendLink } from "./send-link";
import { startSend } from "./start-send";

/** Past this the screen says "confirming" and keeps checking. */
const RECEIPT_MS = 60_000;
const BALANCE_MS = 15_000;

const page: SessionDeps["page"] = {
  hidden: () => document.visibilityState === "hidden",
  onChange(run) {
    document.addEventListener("visibilitychange", run);
    return () => document.removeEventListener("visibilitychange", run);
  },
};

/** One link as one account sees it. Mount it again for another account. `signedIn` is null while the session loads. */
export function useLink(id: string, wallet: Address | null, signedIn: boolean | null) {
  const { getAccessToken } = usePrivy();
  const getWallet = useP2pWalletClient();
  const { username } = useUsername();
  const { units: balance, refetch } = useUsdcBalance(wallet ?? undefined);
  const now = useNow(1_000);

  const send: SessionDeps["send"] = (link) =>
    startSend(link, {
      wallet,
      storage: deviceStorage(),
      balance: refetch,
      getWallet,
      send: ({ walletClient, address, gasCharges, signTypedData }, storage) =>
        sendLink({ id, address: link.address, units: BigInt(link.units), name: link.name, note: link.note, salt: link.salt }, address, {
          attempt: api.attempt,
          chain,
          sign: signTypedData,
          submit: (data) => walletClient.sendTransaction({ account: address, chain: base, to: USDC_ADDRESS_BASE, data }),
          waitReceipt: (hash) => baseClient.waitForTransactionReceipt({ hash, timeout: RECEIPT_MS }),
          networkCost: () => networkCostField(gasCharges),
          storage,
        }),
    });

  // The session outlives each render, so it calls whatever the last one had.
  const latest = useRef({ getAccessToken, username, send });
  useEffect(() => {
    latest.current = { getAccessToken, username, send };
  });

  const [{ api, chain, session }] = useState(() => {
    const calls = createLinkApi(() => latest.current.getAccessToken());
    const api = { ...calls, read: openingRead(calls.read) };
    const chain = baseLinkChain(baseClient);
    const session = createLinkSession({
      id,
      wallet,
      signedIn: signedIn === true,
      api,
      chain,
      storage: deviceStorage(),
      page,
      send: (link) => latest.current.send(link),
      // Under the sender's wallet: only that account finds it in its activity.
      record: (done) => saveReceipt(deviceStorage(), done.wallet, receiptFor(id, done, latest.current.username)),
    });
    return { api, chain, session };
  });

  useEffect(() => (signedIn === null ? undefined : session.start()), [session, signedIn]);
  useAutoRefresh(refetch, refetch, BALANCE_MS);

  const state = useSyncExternalStore(session.subscribe, session.getState, session.getState);
  const { link, error, sending, sent, clockOffset } = state;
  const screen = linkScreen({ link, error, sending, sent, signedIn, wallet, balance, clockOffset, now: now.getTime() });
  return { state, screen, session, balance };
}
