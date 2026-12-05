import { createPublicClient, fallback, http, type Chain, type PublicClient, type Transport } from "viem";
import { arbitrum, base, mainnet, optimism } from "viem/chains";
import type { OwnWalletNetwork } from "@/lib/intents/own-wallet/config";

// Reads only — no signing — so the chain's default public RPC is enough.
// Set NEXT_PUBLIC_BASE_RPC_URL to point at a dedicated provider if it gets rate-limited.
export const baseClient = createPublicClient({
  chain: base,
  transport: http(process.env.NEXT_PUBLIC_BASE_RPC_URL),
});

// Same for Ethereum, Arbitrum and Optimism (own-wallet deposit balances).
// Pimlico's endpoint does not serve eth_getCode/eth_call, so mainnet falls back across public RPCs
// to survive one rate-limiting (the /api/aa/rpc server reads all come from one IP).
const ethereumRpcUrl = process.env.NEXT_PUBLIC_ETHEREUM_RPC_URL;

export const ethereumClient = createPublicClient({
  chain: mainnet,
  transport: fallback([
    ...(ethereumRpcUrl ? [http(ethereumRpcUrl)] : []),
    http(),
    http("https://ethereum-rpc.publicnode.com"),
    http("https://eth.drpc.org"),
  ]),
});

export const arbitrumClient = createPublicClient({
  chain: arbitrum,
  transport: http(process.env.NEXT_PUBLIC_ARBITRUM_RPC_URL),
});

export const optimismClient = createPublicClient({
  chain: optimism,
  transport: http(process.env.NEXT_PUBLIC_OPTIMISM_RPC_URL),
});

export function ownWalletClient(network: OwnWalletNetwork): PublicClient<Transport, Chain> {
  const client = network === "eth" ? ethereumClient : network === "arb" ? arbitrumClient : optimismClient;
  return client as PublicClient<Transport, Chain>;
}
