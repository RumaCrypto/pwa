"use client";

import { useCallback } from "react";
import { toViemAccount, usePrivy, useSign7702Authorization, useWallets } from "@privy-io/react-auth";
import { createWalletClient, custom, isAddress, type Address, type EIP1193Provider, type Transport, type WalletClient } from "viem";
import { DEFAULT_SETTLEMENT_NETWORK } from "@/constants/blockchain";
import { FLAGS } from "@/lib/flags";
import { serializableOwner } from "@/lib/gas/pimlico/owner";
import { createPimlicoSender, type GasCharge, type PimlicoOwner } from "@/lib/gas/pimlico/sender";
import { pimlicoTransport } from "@/lib/gas/pimlico/transport";
import { USDC_ADDRESS_BASE } from "@/lib/usdc";
import { baseClient } from "@/lib/viem";

const DIAMOND = process.env.NEXT_PUBLIC_DIAMOND_ADDRESS;
const DIAMOND_ADDRESS: Address | null = DIAMOND && isAddress(DIAMOND) ? DIAMOND : null;

/**
 * Resolves a signer for the user's Privy wallet, for signing p2p.me orders and
 * transfers. `gasCharges()` lists how the gas of this client's transactions
 * was covered, so the caller can store the order's network cost.
 */
export function useP2pWalletClient() {
  const { user, getAccessToken } = usePrivy();
  const { wallets } = useWallets();
  const { signAuthorization } = useSign7702Authorization();

  return useCallback(async (): Promise<{ walletClient: WalletClient; address: Address; gasCharges: () => GasCharge[] }> => {
    const address = user?.wallet?.address as Address | undefined;
    if (!address) throw new Error("No wallet connected");

    const wallet = wallets.find((candidate) => candidate.address === address) ?? wallets[0];
    if (!wallet) throw new Error("No wallet connected");

    // Embedded wallets default to Ethereum mainnet; without switching first,
    // Privy's provider rejects a Base request at the provider level before
    // ever opening the approval modal.
    await wallet.switchChain(DEFAULT_SETTLEMENT_NETWORK.id);
    const provider = (await wallet.getEthereumProvider()) as EIP1193Provider;
    const charges: GasCharge[] = [];
    const onCharge = (charge: GasCharge) => charges.push(charge);

    const transport: Transport = FLAGS.gasPimlico
      ? pimlicoTransport({
          provider,
          address,
          send: createPimlicoSender({
            // Privy bundles its own viem: same account shape, nominally distinct to TypeScript.
            owner: serializableOwner((await toViemAccount({ wallet })) as unknown as PimlicoOwner),
            client: baseClient,
            chain: DEFAULT_SETTLEMENT_NETWORK,
            gasToken: USDC_ADDRESS_BASE,
            rpcUrl: `${window.location.origin}/api/aa/rpc`,
            getToken: getAccessToken,
            signAuthorization: (input) => signAuthorization(input, { address }),
            diamond: DIAMOND_ADDRESS,
          }),
          onCharge,
        })
      : custom(provider);

    const walletClient = createWalletClient({ account: address, chain: DEFAULT_SETTLEMENT_NETWORK, transport });
    return { walletClient, address, gasCharges: () => [...charges] };
  }, [user?.wallet?.address, wallets, getAccessToken, signAuthorization]);
}
