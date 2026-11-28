import { describe, expect, it, vi } from "vitest";
import { toHex, type Address, type EIP1193Provider, type Hex } from "viem";
import { base } from "viem/chains";
import { ensureGasTransport, gasPrecheck, requestGasTopUp, transportKind } from "./client";

const ADDRESS = "0x65a1501669943F82A8FFf66AE419CBfF03934ba5" as Address;
const TX = { from: ADDRESS, to: "0x4cad6eC90e65baBec9335cAd728DDC610c316368", data: "0x1dc46885", value: "0x0" };
const GAS = 1_500_000n;
const GAS_PRICE = 7_000_000n; // needs 21000000000000 wei with the ×2 margin

function fakeProvider(balance: bigint) {
  const calls: string[] = [];
  const provider = {
    request: vi.fn(async ({ method }: { method: string }) => {
      calls.push(method);
      if (method === "eth_getBalance") return toHex(balance);
      if (method === "eth_estimateGas") return toHex(GAS);
      if (method === "eth_gasPrice") return toHex(GAS_PRICE);
      if (method === "eth_sendTransaction") return "0xsent";
      if (method === "eth_chainId") return toHex(base.id);
      return null;
    }),
  } as unknown as EIP1193Provider;
  return { provider, calls };
}

function send(transport: ReturnType<typeof ensureGasTransport>, method = "eth_sendTransaction", params: unknown = [TX]) {
  return transport({ chain: base, retryCount: undefined }).request({ method, params } as never);
}

describe("requestGasTopUp", () => {
  it("posts the address with the session token", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ status: "not_needed" }), { status: 200 }));
    expect(await requestGasTopUp(ADDRESS, "t", fetchImpl)).toEqual({ status: "not_needed" });
    expect(fetchImpl).toHaveBeenCalledWith("/api/gas/top-up", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer t" },
      body: JSON.stringify({ address: ADDRESS }),
    });
  });

  it("throws the server's error message", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: "Gas top-up limit reached" }), { status: 429 }));
    await expect(requestGasTopUp(ADDRESS, "t", fetchImpl)).rejects.toThrow("Gas top-up limit reached");
  });
});

describe("ensureGasTransport", () => {
  it("sends straight away when the wallet can pay", async () => {
    const { provider, calls } = fakeProvider(21000000000000n);
    const topUp = vi.fn();
    expect(await send(ensureGasTransport({ provider, address: ADDRESS, topUp, waitForReceipt: vi.fn() }))).toBe("0xsent");
    expect(topUp).not.toHaveBeenCalled();
    expect(calls).toContain("eth_sendTransaction");
  });

  it("waits for the top-up to land before sending", async () => {
    const { provider } = fakeProvider(0n);
    const order: string[] = [];
    const topUp = vi.fn(async () => ({ status: "sent" as const, hash: "0xtop" as Hex }));
    const waitForReceipt = vi.fn(async (hash: Hex) => {
      order.push(`receipt:${hash}`);
    });
    (provider.request as ReturnType<typeof vi.fn>).mockImplementation(async ({ method }: { method: string }) => {
      if (method === "eth_sendTransaction") order.push("send");
      if (method === "eth_getBalance") return toHex(0n);
      if (method === "eth_estimateGas") return toHex(GAS);
      if (method === "eth_gasPrice") return toHex(GAS_PRICE);
      return "0xsent";
    });
    await send(ensureGasTransport({ provider, address: ADDRESS, topUp, waitForReceipt }));
    expect(waitForReceipt).toHaveBeenCalledWith("0xtop");
    expect(order).toEqual(["receipt:0xtop", "send"]);
  });

  it("sends without waiting when the server says no top-up was needed", async () => {
    const { provider } = fakeProvider(0n);
    const waitForReceipt = vi.fn();
    await send(ensureGasTransport({ provider, address: ADDRESS, topUp: async () => ({ status: "not_needed" }), waitForReceipt }));
    expect(waitForReceipt).not.toHaveBeenCalled();
  });

  it("does not send, and asks only once, when the top-up fails", async () => {
    const { provider, calls } = fakeProvider(0n);
    const topUp = vi.fn(async () => Promise.reject(new Error("Gas top-ups are unavailable")));
    await expect(send(ensureGasTransport({ provider, address: ADDRESS, topUp, waitForReceipt: vi.fn() }))).rejects.toThrow(
      "Gas top-ups are unavailable",
    );
    expect(topUp).toHaveBeenCalledTimes(1);
    expect(calls).not.toContain("eth_sendTransaction");
  });

  it("does not send when the top-up's receipt never arrives", async () => {
    const { provider, calls } = fakeProvider(0n);
    const waitForReceipt = vi.fn(async () => Promise.reject(new Error("timed out")));
    await expect(
      send(ensureGasTransport({ provider, address: ADDRESS, topUp: async () => ({ status: "sent", hash: "0xtop" }), waitForReceipt })),
    ).rejects.toThrow("timed out");
    expect(waitForReceipt).toHaveBeenCalledTimes(1);
    expect(calls).not.toContain("eth_sendTransaction");
  });

  it("does not send, or top up, a transaction whose estimate says it would revert", async () => {
    const { provider } = fakeProvider(0n);
    const calls: string[] = [];
    (provider.request as ReturnType<typeof vi.fn>).mockImplementation(async ({ method }: { method: string }) => {
      calls.push(method);
      if (method === "eth_estimateGas") throw Object.assign(new Error("execution reverted: BuyOrderAmountExceedsLimit"), { code: 3 });
      if (method === "eth_getBalance") return toHex(0n);
      if (method === "eth_gasPrice") return toHex(GAS_PRICE);
      return "0xsent";
    });
    const topUp = vi.fn();
    const error = await send(ensureGasTransport({ provider, address: ADDRESS, topUp, waitForReceipt: vi.fn() })).catch((e: unknown) => e);
    expect(String((error as Error).message) + String((error as Error).cause)).toMatch(/would fail/);
    expect(topUp).not.toHaveBeenCalled();
    expect(calls).not.toContain("eth_sendTransaction");
  });

  it("still sends, without a top-up, when the estimate fails for a reason other than a revert", async () => {
    const { provider } = fakeProvider(0n);
    (provider.request as ReturnType<typeof vi.fn>).mockImplementation(async ({ method }: { method: string }) => {
      if (method === "eth_estimateGas") throw new Error("fetch failed");
      if (method === "eth_getBalance") return toHex(0n);
      if (method === "eth_gasPrice") return toHex(GAS_PRICE);
      return "0xsent";
    });
    const topUp = vi.fn();
    expect(await send(ensureGasTransport({ provider, address: ADDRESS, topUp, waitForReceipt: vi.fn() }))).toBe("0xsent");
    expect(topUp).not.toHaveBeenCalled();
  });

  it("passes other methods through untouched", async () => {
    const { provider } = fakeProvider(5n);
    expect(await send(ensureGasTransport({ provider, address: ADDRESS, topUp: vi.fn(), waitForReceipt: vi.fn() }), "eth_getBalance", [ADDRESS, "latest"])).toBe(
      toHex(5n),
    );
  });

  it("counts the transaction's own value on top of its gas", async () => {
    const { provider } = fakeProvider(21000000000000n); // covers the gas alone
    const topUp = vi.fn(async () => ({ status: "not_needed" as const }));
    await send(ensureGasTransport({ provider, address: ADDRESS, topUp, waitForReceipt: vi.fn() }), "eth_sendTransaction", [
      { ...TX, value: toHex(1n) },
    ]);
    expect(topUp).toHaveBeenCalledTimes(1);
  });

  it("uses the gas limit the caller set when it is above the estimate", async () => {
    const { provider } = fakeProvider(21000000000000n); // covers the 1.5M estimate, not a 2.1M limit
    const topUp = vi.fn(async () => ({ status: "not_needed" as const }));
    await send(ensureGasTransport({ provider, address: ADDRESS, topUp, waitForReceipt: vi.fn() }), "eth_sendTransaction", [
      { ...TX, gas: toHex(2_100_000n) },
    ]);
    expect(topUp).toHaveBeenCalledTimes(1);
  });
});

describe("gasPrecheck", () => {
  it("leaves a flow's own gas check in charge when the drip is off", async () => {
    expect(await gasPrecheck(false, async () => false)).toBe(false);
  });

  it("passes without asking when the drip will top the wallet up before signing", async () => {
    const check = vi.fn(async () => false);
    expect(await gasPrecheck(true, check)).toBe(true);
    expect(check).not.toHaveBeenCalled();
  });
});

describe("transportKind", () => {
  it("uses the wallet's provider directly when no gas feature is on", () => {
    expect(transportKind({ sponsor: false, gasDrip: false })).toBe("direct");
  });

  it("tops up gas when the drip is on", () => {
    expect(transportKind({ sponsor: false, gasDrip: true })).toBe("drip");
  });

  it("prefers sponsorship when both are on", () => {
    expect(transportKind({ sponsor: true, gasDrip: true })).toBe("sponsored");
  });
});
