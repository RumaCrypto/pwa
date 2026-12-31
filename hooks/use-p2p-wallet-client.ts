"use client";

import { useCallback } from "react";
import { toViemAccount, usePrivy, useSign7702Authorization, useWallets } from "@privy-io/react-auth";
import { createWalletClient, custom, isAddress, type Address, type Transport, type WalletClient } from "viem";
import { DEFAULT_SETTLEMENT_NETWORK } from "@/constants/blockchain";
import { FLAGS } from "@/lib/flags";
import { isShortOfGas, type RpcTransaction } from "@/lib/gas/client";
import { serializableOwner } from "@/lib/gas/pimlico/owner";
import { createPimlicoSender, needsDelegation, toAaCall, type GasCharge, type PimlicoOwner, type SendBatch } from "@/lib/gas/pimlico/sender";
import { pimlicoTransport } from "@/lib/gas/pimlico/transport";
import type { SignBuyFee } from "@/lib/fees/buy-fee-client";
import { USDC_ADDRESS_BASE } from "@/lib/usdc";
import { baseClient } from "@/lib/viem";
import { providerOnChain } from "@/lib/wallet/chain";

const DIAMOND = process.env.NEXT_PUBLIC_DIAMOND_ADDRESS;
const DIAMOND_ADDRESS: Address | null = DIAMOND && isAddress(DIAMOND) ? DIAMOND : null;

/**
 * Resolves a signer for the user's Privy wallet, for signing p2p.me orders and
 * transfers. `gasCharges()` lists how the gas of this client's transactions
 * was covered, so the caller can store the order's network cost.
 * `sendBatch` always goes through Pimlico, even for a wallet with ETH, so
 * several calls land atomically; null without Pimlico. `signTypedData` signs
 * as the wallet's owner key, which USDC checks for the buy fee. `checkGas`
 * throws NotEnoughUsdcForGas when a transaction would leave too little USDC
 * for its gas; it never asks for a signature, so a new wallet isn't checked.
 */
export function useP2pWalletClient() {
  const { user, getAccessToken } = usePrivy();
  const { wallets } = useWallets();
  const { signAuthorization } = useSign7702Authorization();

  return useCallback(async (): Promise<{ walletClient: WalletClient; address: Address; gasCharges: () => GasCharge[]; sendBatch: SendBatch | null; signTypedData: SignBuyFee; checkGas: ((tx: RpcTransaction) => Promise<void>) | null }> => {
    const address = user?.wallet?.address as Address | undefined;
    if (!address) throw new Error("No wallet connected");

    const wallet = wallets.find((candidate) => candidate.address === address) ?? wallets[0];
    if (!wallet) throw new Error("No wallet connected");

    // Privy's provider rejects a request for another chain before opening its
    // modal; switched on the provider itself, as wallet.switchChain may not reach it.
    const provider = await providerOnChain(wallet, DEFAULT_SETTLEMENT_NETWORK.id);
    const charges: GasCharge[] = [];
    const onCharge = (charge: GasCharge) => charges.push(charge);

    // Privy bundles its own viem: same account shape, nominally distinct to TypeScript.
    const makeOwner = async () => serializableOwner((await toViemAccount({ wallet })) as unknown as PimlicoOwner);
    // Only Pimlico needs it up front; the buy fee signer builds it on first use.
    let ownerPromise = FLAGS.gasPimlico ? makeOwner() : undefined;
    const owner = FLAGS.gasPimlico ? await ownerPromise : undefined;
    const send = FLAGS.gasPimlico && owner
      ? createPimlicoSender({
          owner,
          client: baseClient,
          chain: DEFAULT_SETTLEMENT_NETWORK,
          gasToken: USDC_ADDRESS_BASE,
          rpcUrl: `${window.location.origin}/api/aa/rpc`,
          getToken: getAccessToken,
          signAuthorization: (input) => signAuthorization(input, { address }),
          diamond: DIAMOND_ADDRESS,
        })
      : null;
    const transport: Transport = send ? pimlicoTransport({ provider, address, send, onCharge }) : custom(provider);
    const sendBatch: SendBatch | null = send
      ? async (calls) => {
          const { hash, charge } = await send(calls);
          if (charge) onCharge(charge);
          return hash;
        }
      : null;

    const walletClient = createWalletClient({ account: address, chain: DEFAULT_SETTLEMENT_NETWORK, transport });
    const signTypedData: SignBuyFee = async (typedData) => (await (ownerPromise ??= makeOwner())).signTypedData(typedData as never);
    const checkGas = send
      ? async (tx: RpcTransaction) => {
          if (!(await isShortOfGas(provider, address, tx)) || needsDelegation(await baseClient.getCode({ address }))) return;
          await send.price([toAaCall(tx)]);
        }
      : null;
    return { walletClient, address, gasCharges: () => [...charges], sendBatch, signTypedData, checkGas };
  }, [user?.wallet?.address, wallets, getAccessToken, signAuthorization]);
}
