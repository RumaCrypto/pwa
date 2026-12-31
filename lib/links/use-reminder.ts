"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePrivy } from "@privy-io/react-auth";
import type { Address } from "viem";

import { useAutoRefresh } from "@/hooks/use-auto-refresh";
import { useUsdcBalance } from "@/hooks/use-usdc-balance";
import { FLAGS } from "@/lib/flags";
import { createLinkApi } from "./client";
import { forgetLink, readPendingLink, topUpFor } from "./pending-link";
import { deviceStorage } from "./pending-send";
import { checkReminder, type Reminder } from "./reminder";

const CHECK_MS = 60_000;
// Reading a link needs no session.
const api = createLinkApi(async () => null);

/** The link this person left halfway. Null until it is read again. */
export function useReminder() {
  const { ready, authenticated, user } = usePrivy();
  const wallet = ready && authenticated ? (user?.wallet?.address as Address | undefined) : undefined;
  const [found, setFound] = useState<{ wallet: Address; reminder: Reminder } | null>(null);
  const turn = useRef(0);

  const check = useCallback(async () => {
    if (!FLAGS.requestLinks || !wallet) return;
    const mine = ++turn.current;
    const reminder = await checkReminder(wallet, { api, storage: deviceStorage(), now: Date.now });
    if (mine === turn.current) setFound({ wallet, reminder });
  }, [wallet]);
  useEffect(() => {
    void check();
    return () => void turn.current++;
  }, [check]);
  useAutoRefresh(check, check, CHECK_MS);

  const dismiss = (id: string) => {
    forgetLink(deviceStorage(), id);
    turn.current++;
    setFound(null);
  };
  return { reminder: found && found.wallet === wallet ? found.reminder : null, dismiss };
}

/** What this person still needs to add for the link they left halfway. */
export function usePendingTopUp(): { name: string; missing: bigint; suggested: bigint } | null {
  const { user } = usePrivy();
  const { reminder } = useReminder();
  // They have just come from the link, so a failed read doesn't hide it.
  const [saved] = useState(() => (FLAGS.requestLinks ? readPendingLink(deviceStorage(), Date.now()) : null));
  const { units, error } = useUsdcBalance(saved ? user?.wallet?.address : undefined);

  if (!saved || !reminder || reminder === "gone" || (units === null && !error)) return null;
  // Its money may already be on the way.
  if (reminder !== "unknown" && reminder.kind === "confirming") return null;
  const topUp = topUpFor(saved, units);
  return topUp && { name: saved.name, ...topUp };
}
