"use client";

import { useEffect, useRef } from "react";

import { useP2pWalletClient } from "@/hooks/use-p2p-wallet-client";
import { chargeCompletionFee } from "./completion-fee";
import type { Order } from "./orders";
import { usePay } from "./pay-context";

const RETRY_MS = 10_000;
const MAX_TRIES = 6;

/** Charges Ruma's fee once the payment on screen completes; `onCharged` gets the updated order. */
export function useCompletionFee(order: Order | null | undefined, onCharged: (order: Order) => void): void {
  const { getOrder, updateOrder } = usePay();
  // Refs: these change between renders, and must not restart the retries.
  const currentGetWallet = useP2pWalletClient();
  const getWallet = useRef(currentGetWallet);
  const charged = useRef(onCharged);
  useEffect(() => {
    getWallet.current = currentGetWallet;
    charged.current = onCharged;
  });

  const orderId = order?.phase === "completed" ? order.id : null;
  useEffect(() => {
    if (!orderId) return;
    let stopped = false;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function run(id: string) {
      const outcome = await chargeCompletionFee({ orderId: id, getOrder, updateOrder, getWallet: () => getWallet.current() });
      if (stopped) return;
      if (outcome === "charged") {
        const updated = getOrder(id);
        if (updated) charged.current(updated);
      } else if (outcome === "retry" && ++tries < MAX_TRIES) {
        timer = setTimeout(() => run(id), RETRY_MS);
      }
    }

    run(orderId);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [orderId, getOrder, updateOrder]);
}
