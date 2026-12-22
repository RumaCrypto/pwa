"use client";

import { useMemo } from "react";
import { PIMLICO_PAYMASTER } from "@/lib/gas/pimlico/policy";
import { isIntentTransferHash, isOwnIntentAddress } from "@/lib/intents/withdrawals";
import type { KnownAddresses } from "./counterparty";

// Literal reads, so Next inlines them in the browser bundle.
const DIAMOND = process.env.NEXT_PUBLIC_DIAMOND_ADDRESS?.trim();
const TREASURY = process.env.NEXT_PUBLIC_RUMA_TREASURY_ADDRESS?.trim();

export function useKnownAddresses(): KnownAddresses {
  return useMemo(
    () => ({
      diamond: DIAMOND,
      treasury: TREASURY,
      paymaster: PIMLICO_PAYMASTER,
      isOtherNetwork: (address, hash) =>
        typeof window !== "undefined" &&
        (isOwnIntentAddress(localStorage, address) || Boolean(hash && isIntentTransferHash(localStorage, hash))),
    }),
    [],
  );
}
