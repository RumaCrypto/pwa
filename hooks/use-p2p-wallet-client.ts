"use client";

import { useCallback } from "react";
import { toViemAccount, usePrivy, useSign7702Authorization, useWallets } from "@privy-io/react-auth";
import { createWalletClient, custom, isAddress, type Address, type EIP1193Provider, type Hex, type Transport, type WalletClient } from "viem";
import { DEFAULT_SETTLEMENT_NETWORK } from "@/constants/blockchain";
import { FLAGS } from "@/lib/flags";
import { chargeTypedDataJson } from "@/lib/gas/charge";
import { ensureGasTransport, requestGasTopUp, transportKind, type TopUpCharge } from "@/lib/gas/client";
import { createPimlicoSender, type PimlicoOwner } from "@/lib/gas/pimlico/sender";
import { pimlicoTransport } from "@/lib/gas/pimlico/transport";
import { baseClient } from "@/lib/viem";

/** How long to wait for a gas top-up to land before giving up on the send. */
const TOP_UP_RECEIPT_TIMEOUT_MS = 30_000;

const DIAMOND = process.env.NEXT_PUBLIC_DIAMOND_ADDRESS;
const DIAMOND_ADDRESS: Address | null = DIAMOND && isAddress(DIAMOND) ? DIAMOND : null;

/**
 * Resolves a signer for the user's Privy wallet, for signing p2p.me orders and
 * transfers. `topUpCharges()` lists how the gas of this client's transactions
 * was covered, so the caller can store the order's network cost.
 */
export function useP2pWalletClient() {
  const { user, getAccessToken } = usePrivy();
  const { wallets } = useWallets();
  const { signAuthorization } = useSign7702Authorization();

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
    const onTopUp = (charge: TopUpCharge) => charges.push(charge);

    const drip = () =>
      ensureGasTransport({
        provider,
        address,
        topUp: async () =>
          requestGasTopUp(address, await getAccessToken(), {
            signAuthorization: (auth) =>
              provider.request({ method: "eth_signTypedData_v4", params: [address, chargeTypedDataJson(auth)] } as never) as Promise<Hex>,
          }),
        waitForReceipt: async (hash: Hex) => {
          await baseClient.waitForTransactionReceipt({ hash, timeout: TOP_UP_RECEIPT_TIMEOUT_MS });
        },
        onTopUp,
      });

    const pimlico = async () => {
      // When Pimlico will not sponsor, the drip tops the wallet up instead (or it sends as usual).
      const fallback = FLAGS.gasDrip ? drip() : custom(provider);
      return pimlicoTransport({
        provider,
        address,
        sponsor: createPimlicoSender({
          // Privy bundles its own viem: same account shape, nominally distinct to TypeScript.
          owner: (await toViemAccount({ wallet })) as unknown as PimlicoOwner,
          client: baseClient,
          rpcUrl: `${window.location.origin}/api/aa/rpc`,
          getToken: getAccessToken,
          signAuthorization: (input) => signAuthorization(input, { address }),
          diamond: DIAMOND_ADDRESS,
        }),
        fallback: (method, params) => fallback({ chain: DEFAULT_SETTLEMENT_NETWORK }).request({ method, params } as never),
        onTopUp,
      });
    };

    const transports: Record<ReturnType<typeof transportKind>, () => Transport | Promise<Transport>> = {
      direct: () => custom(provider),
      drip,
      pimlico,
    };
    const transport = await transports[transportKind({ pimlico: FLAGS.gasPimlico, gasDrip: FLAGS.gasDrip })]();

    const walletClient = createWalletClient({ account: address, chain: DEFAULT_SETTLEMENT_NETWORK, transport });
    return { walletClient, address, topUpCharges: () => [...charges] };
  }, [user?.wallet?.address, wallets, getAccessToken, signAuthorization]);
}
