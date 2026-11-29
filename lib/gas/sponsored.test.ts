import { describe, expect, it, vi } from "vitest";
import { toHex, type Address, type EIP1193Provider } from "viem";
import { base } from "viem/chains";
import { describeError } from "@/lib/errors/describe-error";
import { simulateRevert, sponsoredTransport } from "./sponsored";

const ADDRESS = "0x65a1501669943F82A8FFf66AE419CBfF03934ba5" as Address;
const TX = { from: ADDRESS, to: "0x4cad6eC90e65baBec9335cAd728DDC610c316368", data: "0x1dc46885", value: "0x0", gas: "0x16e360", type: "0x2", chainId: "0x2105" };

/** A wallet's provider; by default the wallet holds no ETH, so it cannot pay for the transaction's gas. */
function provider(onCall: (method: string) => unknown = () => "0x", balance = 0n) {
  return {
    request: vi.fn(async ({ method }: { method: string }) => {
      if (method === "eth_getBalance") return toHex(balance);
      if (method === "eth_estimateGas") return toHex(1_500_000n);
      if (method === "eth_gasPrice") return toHex(7_000_000n);
      return onCall(method);
    }),
  } as unknown as EIP1193Provider;
}

function send(transport: ReturnType<typeof sponsoredTransport>, method = "eth_sendTransaction", params: unknown = [TX]) {
  return transport({ chain: base, retryCount: undefined }).request({ method, params } as never);
}

describe("sponsoredTransport", () => {
  it("sends through Privy with sponsorship, forwarding only to, data and value", async () => {
    const sendTransaction = vi.fn(async () => ({ hash: "0xsponsored" as const }));
    const transport = sponsoredTransport({ provider: provider(), sendTransaction, address: ADDRESS, chainId: base.id });
    expect(await send(transport)).toBe("0xsponsored");
    expect(sendTransaction).toHaveBeenCalledWith(
      { to: TX.to, data: TX.data, value: "0x0", chainId: base.id },
      { sponsor: true, address: ADDRESS },
    );
  });

  it("sends with the wallet's own ETH, without Privy, when the wallet can pay for its gas", async () => {
    const wallet = provider((method) => (method === "eth_sendTransaction" ? "0xown" : "0x"), 10n ** 15n);
    const sendTransaction = vi.fn(async () => ({ hash: "0xsponsored" as const }));
    const transport = sponsoredTransport({ provider: wallet, sendTransaction, address: ADDRESS, chainId: base.id });
    expect(await send(transport)).toBe("0xown");
    expect(sendTransaction).not.toHaveBeenCalled();
  });

  it("does not let viem retry a failed sponsored send", async () => {
    const sendTransaction = vi.fn(async () => Promise.reject(new Error("transaction_broadcast_failure")));
    const transport = sponsoredTransport({ provider: provider(), sendTransaction, address: ADDRESS, chainId: base.id });
    await expect(send(transport)).rejects.toThrow("transaction_broadcast_failure");
    expect(sendTransaction).toHaveBeenCalledTimes(1);
  });

  it("names the contract's revert reason when the call itself reverts", async () => {
    const reverting = provider((method) => {
      if (method === "eth_call") throw Object.assign(new Error("execution reverted"), { data: "0x13be252b" });
      return "0x";
    });
    const sendTransaction = vi.fn(async () => Promise.reject(new Error("transaction_broadcast_failure")));
    const transport = sponsoredTransport({ provider: reverting, sendTransaction, address: ADDRESS, chainId: base.id });
    // viem wraps transport errors; the decoded reason travels in the cause chain.
    const error = await send(transport).catch((e: unknown) => e);
    expect(describeError(error)).toMatch(/Transaction reverted: /);
  });

  it("passes other methods to the wallet's provider", async () => {
    const p = provider(() => "0x2105");
    const transport = sponsoredTransport({ provider: p, sendTransaction: vi.fn(), address: ADDRESS, chainId: base.id });
    expect(await send(transport, "eth_chainId", [])).toBe("0x2105");
  });
});

describe("simulateRevert", () => {
  it("returns null when the call succeeds on its own", async () => {
    expect(await simulateRevert(provider(), { from: ADDRESS, to: TX.to as Address, data: TX.data as `0x${string}` })).toBeNull();
  });

  it("finds revert data nested in the error's cause", async () => {
    const nested = provider(() => {
      throw new Error("wrapped", { cause: { data: { data: "0xdeadbeef00" } } });
    });
    expect(await simulateRevert(nested, { from: ADDRESS, to: TX.to as Address })).toMatchObject({ selector: "0xdeadbeef" });
  });
});
