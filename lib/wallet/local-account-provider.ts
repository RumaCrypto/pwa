import {
  createWalletClient,
  hexToBigInt,
  http,
  toHex,
  type Address,
  type Chain,
  type EIP1193Provider,
  type Hex,
  type LocalAccount,
  type Transport,
} from "viem";
import type { RpcTransaction } from "@/lib/gas/client";

/**
 * An EIP-1193 provider for a wallet that signs in the page (Para's MPC
 * account), so the app keeps sending `eth_sendTransaction` through one
 * provider, as with an injected wallet, and the Pimlico transport can still
 * step in. Signing requests go to the account; reads go to the public client.
 */
export function localAccountProvider(deps: {
  account: LocalAccount;
  chain: Chain;
  /** Answers reads; typed loosely so any chain's public client fits. */
  publicClient: { request: (args: never) => Promise<unknown> };
  /** RPC used to broadcast signed transactions. */
  rpcUrl?: string;
}): EIP1193Provider {
  const { account, chain, publicClient } = deps;
  const signer = createWalletClient({ account, chain, transport: http(deps.rpcUrl) as Transport });
  const isOwn = (address: unknown) => typeof address === "string" && address.toLowerCase() === account.address.toLowerCase();

  const request = async ({ method, params }: { method: string; params?: unknown }): Promise<unknown> => {
    const args = (params ?? []) as unknown[];
    switch (method) {
      case "eth_accounts":
      case "eth_requestAccounts":
        return [account.address];
      case "eth_chainId":
        return toHex(chain.id);
      case "wallet_switchEthereumChain": {
        const [{ chainId }] = args as [{ chainId: Hex }];
        if (hexToBigInt(chainId) !== BigInt(chain.id)) throw new Error(`This wallet only signs on ${chain.name}`);
        return null;
      }
      case "eth_sendTransaction": {
        const [tx] = args as [RpcTransaction & { from?: Address; nonce?: Hex }];
        if (tx.from && !isOwn(tx.from)) throw new Error("Cannot send from another address");
        return signer.sendTransaction({
          account,
          chain,
          to: tx.to ?? undefined,
          data: tx.data,
          value: tx.value ? hexToBigInt(tx.value) : undefined,
          gas: tx.gas ? hexToBigInt(tx.gas) : undefined,
          nonce: tx.nonce ? Number(hexToBigInt(tx.nonce)) : undefined,
        } as never);
      }
      case "personal_sign": {
        const [data, address] = args as [Hex, Address];
        if (!isOwn(address)) throw new Error("Cannot sign for another address");
        return account.signMessage({ message: { raw: data } });
      }
      case "eth_signTypedData_v4": {
        const [address, typedData] = args as [Address, string | object];
        if (!isOwn(address)) throw new Error("Cannot sign for another address");
        const parsed = typeof typedData === "string" ? JSON.parse(typedData) : typedData;
        return account.signTypedData(parsed);
      }
      default:
        return publicClient.request({ method, params } as never);
    }
  };

  return { request, on: () => undefined, removeListener: () => undefined } as unknown as EIP1193Provider;
}
