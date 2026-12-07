import { describe, expect, it, vi } from "vitest";
import { hexToBigInt, toHex, type Address, type EIP1193Provider, type Hex } from "viem";
import { base } from "viem/chains";
import { NotEnoughUsdcForGas, SponsorshipRefused } from "./sender";
import { pimlicoTransport } from "./transport";

const ADDRESS = "0x65a1501669943F82A8FFf66AE419CBfF03934ba5" as Address;
const TX = { from: ADDRESS, to: "0x4cad6eC90e65baBec9335cAd728DDC610c316368", data: "0x1dc46885", value: "0x0" } as const;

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

/** viem wraps what a transport throws; the error we threw is somewhere down the `cause` chain. */
function chain(error: unknown): unknown[] {
  const found: unknown[] = [];
  for (let e = error; e && found.length < 10; e = (e as { cause?: unknown }).cause) found.push(e);
  return found;
}

describe("pimlicoTransport", () => {
  it("sends with the wallet's own ETH, never asking Pimlico, when the wallet can pay", async () => {
    const { provider, calls } = wallet(10n ** 15n);
    const sendOperation = vi.fn();
    expect(await send(pimlicoTransport({ provider, address: ADDRESS, send: sendOperation, onCharge: vi.fn() }))).toBe("0xdirect");
    expect(sendOperation).not.toHaveBeenCalled();
    expect(calls).toContain("eth_sendTransaction");
  });

  it("records the charge of a sent operation", async () => {
    const { provider, calls } = wallet();
    const sendOperation = vi.fn(async () => ({ hash: "0xsponsored" as Hex, charge: { kind: "free" as const } }));
    const onCharge = vi.fn();
    expect(await send(pimlicoTransport({ provider, address: ADDRESS, send: sendOperation, onCharge }))).toBe("0xsponsored");
    expect(sendOperation).toHaveBeenCalledWith([{ to: TX.to, data: TX.data, value: hexToBigInt(TX.value) }], undefined);
    expect(onCharge).toHaveBeenCalledWith({ kind: "free" });
    expect(calls).not.toContain("eth_sendTransaction");
  });

  it("records a paid charge", async () => {
    const { provider } = wallet();
    const sendOperation = vi.fn(async () => ({ hash: "0xpaid" as Hex, charge: { kind: "paid" as const, usdc: 120_000n } }));
    const onCharge = vi.fn();
    await send(pimlicoTransport({ provider, address: ADDRESS, send: sendOperation, onCharge }));
    expect(onCharge).toHaveBeenCalledWith({ kind: "paid", usdc: 120_000n });
  });

  it("does not record anything when the charge is unknown", async () => {
    const { provider } = wallet();
    const sendOperation = vi.fn(async () => ({ hash: "0xunknown" as Hex, charge: null }));
    const onCharge = vi.fn();
    expect(await send(pimlicoTransport({ provider, address: ADDRESS, send: sendOperation, onCharge }))).toBe("0xunknown");
    expect(onCharge).not.toHaveBeenCalled();
  });

  it("surfaces a refusal instead of sending another way", async () => {
    const { provider, calls } = wallet();
    const refusal = new SponsorshipRefused("sponsorshipPolicy limit reached");
    const sendOperation = vi.fn(async () => Promise.reject(refusal));
    const error = await send(pimlicoTransport({ provider, address: ADDRESS, send: sendOperation, onCharge: vi.fn() })).catch((e: unknown) => e);
    const covered = chain(error).find((e) => e instanceof Error && e.message === "The network cost could not be covered") as Error;
    expect(covered.cause).toBe(refusal);
    expect(calls).not.toContain("eth_sendTransaction");
    expect(sendOperation).toHaveBeenCalledTimes(1);
  });

  it("lets NotEnoughUsdcForGas through unchanged", async () => {
    const { provider } = wallet();
    const shortOfUsdc = new NotEnoughUsdcForGas(250_000n);
    const sendOperation = vi.fn(async () => Promise.reject(shortOfUsdc));
    const error = await send(pimlicoTransport({ provider, address: ADDRESS, send: sendOperation, onCharge: vi.fn() })).catch((e: unknown) => e);
    expect(chain(error)).toContain(shortOfUsdc);
  });

  it("never sends again once the user operation went out", async () => {
    const { provider, calls } = wallet();
    const sendOperation = vi.fn(async () => Promise.reject(new Error("UserOperation receipt timeout")));
    const error = await send(pimlicoTransport({ provider, address: ADDRESS, send: sendOperation, onCharge: vi.fn() })).catch((e: unknown) => e);
    expect(String((error as Error).message) + String((error as Error).cause)).toMatch(/receipt timeout/);
    expect(calls).not.toContain("eth_sendTransaction");
    expect(sendOperation).toHaveBeenCalledTimes(1);
  });

  it("passes other methods to the wallet's provider", async () => {
    const { provider } = wallet(5n);
    const transport = pimlicoTransport({ provider, address: ADDRESS, send: vi.fn(), onCharge: vi.fn() });
    expect(await transport({ chain: base, retryCount: undefined }).request({ method: "eth_getBalance", params: [ADDRESS, "latest"] } as never)).toBe(toHex(5n));
  });
});
