"use client";

import { useCallback } from "react";
import { toViemAccount, usePrivy, useSign7702Authorization, useWallets } from "@privy-io/react-auth";
import { createWalletClient, custom, type Address, type Transport, type WalletClient } from "viem";
import { FLAGS } from "@/lib/flags";
import { serializableOwner } from "@/lib/gas/pimlico/owner";
import { isShortOfGas, type RpcTransaction } from "@/lib/gas/client";
import { createPimlicoSender, toAaCall, type GasCharge, type PimlicoOwner, type SendStage } from "@/lib/gas/pimlico/sender";
import { chargeInUsdcUnits } from "@/lib/gas/operating-costs";
import { pimlicoTransport } from "@/lib/gas/pimlico/transport";
import { OWN_WALLET_TOKENS, ownWalletChain, type OwnWalletNetwork } from "@/lib/intents/own-wallet/config";
import { ownWalletClient } from "@/lib/viem";
import { providerOnChain } from "@/lib/wallet/chain";

/**
 * A signer for the user's Privy wallet on an own-wallet network. A token send
 * the wallet cannot pay native gas for goes through Pimlico, paying in `gasToken`
 * (the token being sent); `gasToken: null` (ETH) uses the wallet as it is.
 * `gasCharges()` lists what Pimlico charged (in USDC's 6 decimals); ETH sends add none.
 * `setStageListener` hears the stages of the next Pimlico send. `priceGas` says what
 * a send would cost in the gas token without sending it: 0 when the wallet pays in ETH.
 */
export function useOwnWalletClient() {
  const { user, getAccessToken } = usePrivy();
  const { wallets } = useWallets();
  const { signAuthorization } = useSign7702Authorization();

  return useCallback(
    async (network: OwnWalletNetwork, gasToken: Address | null): Promise<{
      walletClient: WalletClient;
      address: Address;
      gasCharges: () => GasCharge[];
      setStageListener: (listener: ((stage: SendStage) => void) | undefined) => void;
      priceGas?: (tx: RpcTransaction) => Promise<bigint>;
    }> => {
      const address = user?.wallet?.address as Address | undefined;
      if (!address) throw new Error("No wallet connected");

      const wallet = wallets.find((candidate) => candidate.address === address) ?? wallets[0];
      if (!wallet) throw new Error("No wallet connected");

      const chain = ownWalletChain(network);
      // Not wallet.switchChain: Privy's leaves this wallet's provider on Base (see providerOnChain).
      const provider = await providerOnChain(wallet, chain.id);
      const charges: GasCharge[] = [];
      const gasTokenEntry = OWN_WALLET_TOKENS[network].find((t) => gasToken !== null && t.address?.toLowerCase() === gasToken.toLowerCase());
      const onCharge = (charge: GasCharge) => charges.push(gasTokenEntry ? chargeInUsdcUnits(charge, gasTokenEntry.decimals) : charge);
      let stageListener: ((stage: SendStage) => void) | undefined;

      const sender =
        FLAGS.gasPimlico && gasToken
          ? createPimlicoSender({
              // Privy bundles its own viem: same account shape, nominally distinct to TypeScript.
              owner: serializableOwner((await toViemAccount({ wallet })) as unknown as PimlicoOwner),
              client: ownWalletClient(network),
              chain,
              gasToken,
              resetApproval: gasTokenEntry?.resetsApproval ?? false,
              rpcUrl: `${window.location.origin}/api/aa/rpc?network=${network}`,
              getToken: getAccessToken,
              signAuthorization: (input) => signAuthorization(input, { address }),
              // No p2p.me calls off Base.
              diamond: null,
            })
          : null;
      const transport: Transport = sender ? pimlicoTransport({ provider, address, send: sender, onCharge, onStage: () => stageListener }) : custom(provider);

      const walletClient = createWalletClient({ account: address, chain, transport });
      return {
        walletClient,
        address,
        gasCharges: () => [...charges],
        setStageListener: (listener) => {
          stageListener = listener;
        },
        // Pimlico only sends what the wallet's ETH can't pay for (see pimlicoTransport).
        priceGas: sender ? async (tx) => ((await isShortOfGas(provider, address, tx)) ? sender.price([toAaCall(tx)]) : 0n) : undefined,
      };
    },
    [user?.wallet?.address, wallets, getAccessToken, signAuthorization],
  );
}
