import { describe, expect, it, vi } from "vitest";
import { createWalletClient, custom, erc20Abi } from "viem";
import { arbitrum, base, mainnet, optimism, bsc } from "viem/chains";
import { failedBeforeBroadcast } from "@/lib/intents/withdraw-execution";
import { privyChains, providerOnChain } from "./chain";

const OWNER = "0xb84639552171E6F30c7a1f0F0E337dE57B31422C";

/**
 * Privy's embedded wallet as 3.42 builds it: `switchChain` only sets React
 * state, and each provider is created on the chain the wallet object was
 * rendered with, then switches itself on `wallet_switchEthereumChain`.
 */
function privyLikeWallet(renderedChainId: number) {
  const state = { chainId: renderedChainId };
  const provider = () => {
    let chainId = renderedChainId;
    return {
      request: vi.fn(async ({ method, params }: { method: string; params?: unknown[] }) => {
        if (method === "eth_chainId") return `0x${chainId.toString(16)}`;
        if (method === "wallet_switchEthereumChain") {
          chainId = Number((params![0] as { chainId: string }).chainId);
          return null;
        }
        throw new Error(`unexpected ${method}`);
      }),
    };
  };
  return {
    state,
    switchChain: vi.fn(async (id: number) => void (state.chainId = id)),
    getEthereumProvider: vi.fn(async () => provider()),
  };
}

describe("providerOnChain", () => {
  it("reproduces the arb failure: after wallet.switchChain the provider is still on Base", async () => {
    const wallet = privyLikeWallet(base.id);
    await wallet.switchChain(arbitrum.id);
    const stale = await wallet.getEthereumProvider();
    const client = createWalletClient({ account: OWNER, chain: arbitrum, transport: custom(stale) });
    const err = await client
      .writeContract({ address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", abi: erc20Abi, functionName: "transfer", args: [OWNER, 1n] })
      .catch((e: unknown) => e);
    expect(failedBeforeBroadcast(err)).toBe(true);
  });

  it("switches the provider itself, without touching the wallet's shared chain", async () => {
    const wallet = privyLikeWallet(base.id);
    const provider = await providerOnChain(wallet, arbitrum.id);
    const client = createWalletClient({ account: OWNER, chain: arbitrum, transport: custom(provider) });
    expect(await client.getChainId()).toBe(arbitrum.id);
    expect(wallet.switchChain).not.toHaveBeenCalled();
    // A Base send made next still gets a Base provider.
    expect(await (await providerOnChain(wallet, base.id)).request({ method: "eth_chainId" })).toBe("0x2105");
  });

  it("does not switch a provider already on the chain", async () => {
    const wallet = privyLikeWallet(base.id);
    const provider = await providerOnChain(wallet, base.id);
    expect(provider.request).not.toHaveBeenCalledWith(expect.objectContaining({ method: "wallet_switchEthereumChain" }));
  });

  it("throws when the provider stays on another chain", async () => {
    const provider = { request: vi.fn(async ({ method }: { method: string }) => (method === "eth_chainId" ? "0x2105" : null)) };
    await expect(providerOnChain({ getEthereumProvider: async () => provider }, arbitrum.id)).rejects.toThrow(/8453.*42161/);
  });
});

describe("privyChains", () => {
  it("adds the own-wallet chains after Base only when that feature is on", () => {
    expect(privyChains(base, false)).toEqual([base]);
    expect(privyChains(base, true).map((c) => c.id)).toEqual([base.id, mainnet.id, arbitrum.id, optimism.id, bsc.id]);
  });
});
