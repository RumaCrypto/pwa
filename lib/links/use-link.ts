"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePrivy } from "@privy-io/react-auth";
import { encodeFunctionData, type Address } from "viem";
import { base } from "viem/chains";

import { useAutoRefresh } from "@/hooks/use-auto-refresh";
import { useNow } from "@/hooks/use-now";
import { useP2pWalletClient } from "@/hooks/use-p2p-wallet-client";
import { useUsdcBalance } from "@/hooks/use-usdc-balance";
import { findInCauses } from "@/lib/gas/gas-error";
import { networkCostField } from "@/lib/gas/operating-costs";
import { NotEnoughUsdcForGas } from "@/lib/gas/pimlico/sender";
import { useSend } from "@/lib/send/send-context";
import { USDC_ADDRESS_BASE, erc20TransferAbi } from "@/lib/usdc";
import { baseClient } from "@/lib/viem";
import { baseLinkChain } from "./chain";
import { createLinkApi } from "./client";
import { within } from "./deadline";
import { createLinkSession, type SessionDeps } from "./link-session";
import type { DeviceStorage } from "./pending-send";
import { linkScreen, type OpenLink } from "./screen-state";
import { LinkSendError, sendLink } from "./send-link";

const WALLET_MS = 30_000;
const PRICE_MS = 15_000;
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

function deviceStorage(): DeviceStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** One link as one account sees it. Mount it again for another account. `signedIn` is null while the session loads. */
export function useLink(id: string, wallet: Address | null, signedIn: boolean | null) {
  const { getAccessToken } = usePrivy();
  const getWallet = useP2pWalletClient();
  const { recordRumaTransfer } = useSend();
  const { units: balance, refetch } = useUsdcBalance(wallet ?? undefined);
  const now = useNow(1_000);

  /** Checks what sending needs, then sends. Throws only when nothing was sent. */
  const send: SessionDeps["send"] = async (link) => {
    const storage = deviceStorage();
    const units = BigInt(link.units);
    const available = await refetch();
    if (available === null || !storage) throw new LinkSendError("not-started");
    if (available < units) return { kind: "short" };

    const { walletClient, address, gasCharges, signTypedData, checkGas } = await within(WALLET_MS, getWallet());
    if (address.toLowerCase() !== wallet?.toLowerCase()) throw new LinkSendError("not-started");
    await within(PRICE_MS, requireGas(checkGas, link)).catch((cause: unknown) => {
      // Any other failure says nothing about the balance: the send checks again.
      if (findInCauses(cause, (e): e is NotEnoughUsdcForGas => e instanceof NotEnoughUsdcForGas)) throw new LinkSendError("uncovered", { cause });
    });

    const networkCost = () => networkCostField(gasCharges);
    const result = await sendLink({ id, address: link.address, units, name: link.name, salt: link.salt }, address, {
      attempt: api.attempt,
      chain,
      sign: signTypedData,
      submit: (data) => walletClient.sendTransaction({ account: address, chain: base, to: USDC_ADDRESS_BASE, data }),
      waitReceipt: (hash) => baseClient.waitForTransactionReceipt({ hash, timeout: RECEIPT_MS }),
      networkCost,
      storage,
      report: (hash) => api.verify(id, hash),
    });
    return { ...result, networkCost: networkCost() };
  };

  // The session outlives each render, so it calls whatever the last one had.
  const latest = useRef({ getAccessToken, recordRumaTransfer, send });
  useEffect(() => {
    latest.current = { getAccessToken, recordRumaTransfer, send };
  });

  const [{ api, chain, session }] = useState(() => {
    const api = createLinkApi(() => latest.current.getAccessToken());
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
      record: ({ txHash, address, units, paidAt, networkCost }) =>
        void latest.current.recordRumaTransfer({ txHash, address, units, paidAt: new Date(paidAt * 1_000), networkCost }),
    });
    return { api, chain, session };
  });

  useEffect(() => (signedIn === null ? undefined : session.start()), [session, signedIn]);
  useAutoRefresh(refetch, refetch, BALANCE_MS);

  const state = useSyncExternalStore(session.subscribe, session.getState, session.getState);
  const { link, error, sending, clockOffset } = state;
  const screen = linkScreen({ link, error, sending, signedIn, wallet, balance, clockOffset, now: now.getTime() });
  return { state, screen, session, balance };
}

type CheckGas = Awaited<ReturnType<ReturnType<typeof useP2pWalletClient>>>["checkGas"];

/** Prices a plain transfer of the same amount: the real one needs a signature first. */
async function requireGas(checkGas: CheckGas, { address, units }: OpenLink): Promise<void> {
  const data = encodeFunctionData({ abi: erc20TransferAbi, functionName: "transfer", args: [address, BigInt(units)] });
  await checkGas?.({ to: USDC_ADDRESS_BASE, data });
}
