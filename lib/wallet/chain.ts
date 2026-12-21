import { toHex, type Chain, type EIP1193Provider } from "viem";
import { mainnet, arbitrum, optimism, bsc } from "viem/chains";

/** A Privy wallet, as far as its provider goes. */
export type ProviderSource = { getEthereumProvider(): Promise<unknown> };

/**
 * The wallet's provider, on `chainId` and checked. Privy's embedded
 * `wallet.switchChain` only sets React state: a wallet object already held keeps
 * creating providers on its old chain. Each provider switches itself, so this
 * one is switched directly, leaving the chain other screens get untouched.
 */
export async function providerOnChain(wallet: ProviderSource, chainId: number): Promise<EIP1193Provider> {
  const provider = (await wallet.getEthereumProvider()) as EIP1193Provider;
  const current = async () => Number(await provider.request({ method: "eth_chainId" }));
  if ((await current()) === chainId) return provider;
  await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: toHex(chainId) }] });
  const now = await current();
  if (now !== chainId) throw new Error(`Wallet is on chain ${now}, not ${chainId}`);
  return provider;
}

/** Privy's supportedChains: its provider refuses any other chain. Base first, as the default. */
export function privyChains(base: Chain, ownWalletDeposits: boolean): [Chain, ...Chain[]] {
  return ownWalletDeposits ? [base, mainnet, arbitrum, optimism, bsc] : [base];
}
