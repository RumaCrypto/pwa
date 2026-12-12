"use client";

import { useEffect } from "react";
import { usePrivy } from "@privy-io/react-auth";

import { collectBuyFeeNow, registerBuyFeeAuth } from "@/lib/fees/buy-fee-client";
import type { Order as PayOrder } from "@/lib/pay/orders";
import type { Order } from "./orders";

const RETRY_MS = 15_000;
const MAX_TRIES = 8;

/**
 * Hands a buy or QR pay order's fee authorization to the server if placing could not,
 * and asks it to collect once the order completes. The server's sweep
 * collects whatever this misses, e.g. when the screen is closed.
 */
export function useBuyFeeCollection<T extends Order | PayOrder>(
  order: T | null | undefined,
  updateOrder: (id: string, patch: Partial<Pick<T, "buyFee" | "rumaFeeCharged">>) => T | undefined
): void {
  const { getAccessToken } = usePrivy();

  useEffect(() => {
    const buyFee = order?.buyFee;
    if (!order || !buyFee || order.rumaFeeCharged || order.phase === "failed") return;
    if (buyFee.registered && order.phase !== "completed") return;

    const current = order;
    let stopped = false;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function retry() {
      if (!stopped && ++tries < MAX_TRIES) timer = setTimeout(run, RETRY_MS);
    }

    async function run() {
      if (!buyFee) return;
      if (!buyFee.registered) {
        const ok = await registerBuyFeeAuth(current.p2pOrderId, buyFee.auth, getAccessToken).catch(() => false);
        if (stopped) return;
        // The update re-runs this effect, which collects if the order completed.
        if (ok) updateOrder(current.id, { buyFee: { ...buyFee, registered: true } });
        else retry();
        return;
      }

      const outcome = await collectBuyFeeNow(current.p2pOrderId, getAccessToken).catch(() => null);
      if (stopped) return;
      if (outcome === "collected" || outcome === "already") updateOrder(current.id, { rumaFeeCharged: true });
      else if (outcome === null || outcome === "pending" || outcome === "busy") retry();
    }

    run();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [order, updateOrder, getAccessToken]);
}
