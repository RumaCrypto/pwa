"use client";

import { useCallback } from "react";
import { useClient } from "@getpara/react-sdk";
import { createParaViemAccount } from "@getpara/viem-v2-integration";
import { createWalletClient, custom, isAddress, type Address, type Transport, type WalletClient } from "viem";
import { DEFAULT_SETTLEMENT_NETWORK } from "@/constants/blockchain";
import { useAuth } from "@/hooks/use-auth";
import { FLAGS } from "@/lib/flags";
import { createPimlicoSender, type GasCharge, type PimlicoOwner } from "@/lib/gas/pimlico/sender";
import { pimlicoTransport } from "@/lib/gas/pimlico/transport";
import { baseClient } from "@/lib/viem";
import { localAccountProvider } from "@/lib/wallet/local-account-provider";

const DIAMOND = process.env.NEXT_PUBLIC_DIAMOND_ADDRESS;
const DIAMOND_ADDRESS: Address | null = DIAMOND && isAddress(DIAMOND) ? DIAMOND : null;

/**
 * Resolves a signer for the user's Para wallet, for signing p2p.me orders and
 * transfers. `gasCharges()` lists how the gas of this client's transactions
 * was covered, so the caller can store the order's network cost.
 */
export function useP2pWalletClient() {
  const para = useClient();
  const { user, getAccessToken } = useAuth();
  const address = user?.address;

  return useCallback(async (): Promise<{ walletClient: WalletClient; address: Address; gasCharges: () => GasCharge[] }> => {
    if (!para || !address) throw new Error("No wallet connected");

    // Para signs in the page (MPC), so the account works on any chain without switching.
    const account = createParaViemAccount({ para, address });
    const provider = localAccountProvider({
      account,
      chain: DEFAULT_SETTLEMENT_NETWORK,
      publicClient: baseClient,
      rpcUrl: process.env.NEXT_PUBLIC_BASE_RPC_URL,
    });
    const charges: GasCharge[] = [];
    const onCharge = (charge: GasCharge) => charges.push(charge);

    const transport: Transport = FLAGS.gasPimlico
      ? pimlicoTransport({
          provider,
          address,
          send: createPimlicoSender({
            owner: account as PimlicoOwner,
            client: baseClient,
            rpcUrl: `${window.location.origin}/api/aa/rpc`,
            getToken: getAccessToken,
            signAuthorization: (input) => account.signAuthorization!(input),
            diamond: DIAMOND_ADDRESS,
          }),
          onCharge,
        })
      : custom(provider);

    const walletClient = createWalletClient({ account: address, chain: DEFAULT_SETTLEMENT_NETWORK, transport });
    return { walletClient, address, gasCharges: () => [...charges] };
  }, [para, address, getAccessToken]);
}
