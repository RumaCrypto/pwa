"use client";

import { useCallback } from "react";
import { usePrivy, useSendTransaction, useWallets } from "@privy-io/react-auth";
import { createWalletClient, custom, type Address, type EIP1193Provider, type Hex, type Transport, type WalletClient } from "viem";
import { DEFAULT_SETTLEMENT_NETWORK } from "@/constants/blockchain";
import { FLAGS } from "@/lib/flags";
import { chargeTypedDataJson } from "@/lib/gas/charge";
import { ensureGasTransport, requestGasTopUp, transportKind, type TopUpCharge } from "@/lib/gas/client";
import { sponsoredTransport } from "@/lib/gas/sponsored";
import { baseClient } from "@/lib/viem";

/** How long to wait for a gas top-up to land before giving up on the send. */
const TOP_UP_RECEIPT_TIMEOUT_MS = 30_000;

/**
 * Resolves a signer for the user's Privy wallet, for signing p2p.me orders and
 * transfers. `topUpCharges()` lists the gas top-ups this client triggered, so
 * the caller can store the order's network cost.
 */
export function useP2pWalletClient() {
  const { user, getAccessToken } = usePrivy();
  const { wallets } = useWallets();
  const { sendTransaction } = useSendTransaction();

  return useCallback(async (): Promise<{ walletClient: WalletClient; address: Address; topUpCharges: () => TopUpCharge[] }> => {
    const address = user?.wallet?.address as Address | undefined;
    if (!address) throw new Error("No wallet connected");

    const wallet = wallets.find((candidate) => candidate.address === address) ?? wallets[0];
    if (!wallet) throw new Error("No wallet connected");

    // Embedded wallets default to Ethereum mainnet; without switching first,
    // Privy's provider rejects a Base request at the provider level before
    // ever opening the approval modal.
    await wallet.switchChain(DEFAULT_SETTLEMENT_NETWORK.id);
    const provider = (await wallet.getEthereumProvider()) as EIP1193Provider;
    const charges: TopUpCharge[] = [];

    const transports: Record<ReturnType<typeof transportKind>, () => Transport> = {
      direct: () => custom(provider),
      sponsored: () => sponsoredTransport({ provider, sendTransaction, address, chainId: DEFAULT_SETTLEMENT_NETWORK.id }),
      drip: () =>
        ensureGasTransport({
          provider,
          address,
          topUp: async () =>
            requestGasTopUp(address, await getAccessToken(), {
              signAuthorization: (auth) =>
                provider.request({
                  method: "eth_signTypedData_v4",
                  params: [address, chargeTypedDataJson(auth)],
                } as never) as Promise<Hex>,
            }),
          waitForReceipt: async (hash: Hex) => {
            await baseClient.waitForTransactionReceipt({ hash, timeout: TOP_UP_RECEIPT_TIMEOUT_MS });
          },
          onTopUp: (charge) => charges.push(charge),
        }),
    };
    const transport = transports[transportKind({ sponsor: FLAGS.gasSponsorship, gasDrip: FLAGS.gasDrip })]();

    const walletClient = createWalletClient({ account: address, chain: DEFAULT_SETTLEMENT_NETWORK, transport });
    return { walletClient, address, topUpCharges: () => [...charges] };
  }, [user?.wallet?.address, wallets, sendTransaction, getAccessToken]);
}
