import { describe, expect, it, vi } from "vitest";
import { toHex, type Address, type EIP1193Provider, type Hex } from "viem";
import { base } from "viem/chains";
import { SponsorshipRefused, pimlicoTransport } from "./transport";

const ADDRESS = "0x65a1501669943F82A8FFf66AE419CBfF03934ba5" as Address;
const TX = { from: ADDRESS, to: "0x4cad6eC90e65baBec9335cAd728DDC610c316368", data: "0x1dc46885", value: "0x0" };

/** A wallet's provider; with no ETH by default, so it cannot pay for a 1.5M-gas call. */
function wallet(balance = 0n) {
  const calls: string[] = [];
  const provider = {
    request: vi.fn(async ({ method }: { method: string }) => {
      calls.push(method);
      if (method === "eth_getBalance") return toHex(balance);
      if (method === "eth_estimateGas") return toHex(1_500_000n);
      if (method === "eth_gasPrice") return toHex(7_000_000n);
      if (method === "eth_sendTransaction") return "0xdirect";
      return "0x";
    }),
  } as unknown as EIP1193Provider;
  return { provider, calls };
}

function send(transport: ReturnType<typeof pimlicoTransport>) {
  return transport({ chain: base, retryCount: undefined }).request({ method: "eth_sendTransaction", params: [TX] } as never);
}

describe("pimlicoTransport", () => {
  it("sends with the wallet's own ETH, never asking Pimlico, when the wallet can pay", async () => {
    const { provider, calls } = wallet(10n ** 15n);
    const sponsor = vi.fn();
    expect(await send(pimlicoTransport({ provider, address: ADDRESS, sponsor, fallback: vi.fn() }))).toBe("0xdirect");
    expect(sponsor).not.toHaveBeenCalled();
    expect(calls).toContain("eth_sendTransaction");
  });

  it("sponsors through Pimlico when the wallet cannot pay, and counts it as free", async () => {
    const { provider, calls } = wallet();
    const sponsor = vi.fn(async () => ({ hash: "0xsponsored" as Hex, charge: { kind: "free" as const } }));
    const onTopUp = vi.fn();
    expect(await send(pimlicoTransport({ provider, address: ADDRESS, sponsor, fallback: vi.fn(), onTopUp }))).toBe("0xsponsored");
    expect(sponsor).toHaveBeenCalledWith(expect.objectContaining({ to: TX.to, data: TX.data, value: TX.value }));
    expect(onTopUp).toHaveBeenCalledWith({ kind: "free" });
    expect(calls).not.toContain("eth_sendTransaction");
  });

  it("falls back once when Pimlico refuses before anything was sent", async () => {
    const { provider } = wallet();
    const sponsor = vi.fn(async () => Promise.reject(new SponsorshipRefused("sponsorshipPolicy limit reached")));
    const fallback = vi.fn(async () => "0xfallback");
    expect(await send(pimlicoTransport({ provider, address: ADDRESS, sponsor, fallback }))).toBe("0xfallback");
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(fallback).toHaveBeenCalledWith("eth_sendTransaction", [TX]);
    expect(sponsor).toHaveBeenCalledTimes(1);
  });

  it("never sends again once the user operation went out", async () => {
    const { provider, calls } = wallet();
    const sponsor = vi.fn(async () => Promise.reject(new Error("UserOperation receipt timeout")));
    const fallback = vi.fn();
    const error = await send(pimlicoTransport({ provider, address: ADDRESS, sponsor, fallback })).catch((e: unknown) => e);
    expect(String((error as Error).message) + String((error as Error).cause)).toMatch(/receipt timeout/);
    expect(fallback).not.toHaveBeenCalled();
    expect(calls).not.toContain("eth_sendTransaction");
    expect(sponsor).toHaveBeenCalledTimes(1);
  });

  it("passes other methods to the wallet's provider", async () => {
    const { provider } = wallet(5n);
    const transport = pimlicoTransport({ provider, address: ADDRESS, sponsor: vi.fn(), fallback: vi.fn() });
    expect(await transport({ chain: base, retryCount: undefined }).request({ method: "eth_getBalance", params: [ADDRESS, "latest"] } as never)).toBe(toHex(5n));
  });
});
