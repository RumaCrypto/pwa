import { createPublicClient, fallback, http, type Chain, type PublicClient, type Transport } from "viem";
import { arbitrum, base, bsc, mainnet, optimism } from "viem/chains";
import type { OwnWalletNetwork } from "@/lib/intents/own-wallet/config";

// Reads only — no signing — so the chain's default public RPC is enough.
// Set NEXT_PUBLIC_BASE_RPC_URL to point at a dedicated provider if it gets rate-limited.
export const baseClient = createPublicClient({
  chain: base,
  transport: http(process.env.NEXT_PUBLIC_BASE_RPC_URL),
});

// Same for Ethereum, Arbitrum, Optimism and BNB Smart Chain (own-wallet deposit balances).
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

const bscRpcUrl = process.env.NEXT_PUBLIC_BSC_RPC_URL;

export const bscClient = createPublicClient({
  chain: bsc,
  transport: fallback([
    ...(bscRpcUrl ? [http(bscRpcUrl)] : []),
    http("https://bsc-dataseed.bnbchain.org"),
    http("https://bsc-rpc.publicnode.com"),
  ]),
});

const OWN_WALLET_CLIENTS = { eth: ethereumClient, arb: arbitrumClient, op: optimismClient, bsc: bscClient } satisfies Record<OwnWalletNetwork, unknown>;

export function ownWalletClient(network: OwnWalletNetwork): PublicClient<Transport, Chain> {
  return OWN_WALLET_CLIENTS[network] as PublicClient<Transport, Chain>;
}
