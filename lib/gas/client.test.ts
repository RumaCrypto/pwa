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
  const TREASURY = "0x1111111111111111111111111111111111111111";
  const NONCE = `0x${"cd".repeat(32)}` as Hex;
  const respond = (...bodies: Array<[number, unknown]>) => {
    const queue = [...bodies];
    return vi.fn(async () => {
      const [status, body] = queue.shift()!;
      return new Response(JSON.stringify(body), { status });
    });
  };
  const signDeps = (fetchImpl: ReturnType<typeof respond>, signAuthorization = vi.fn(async () => "0x5167" as Hex)) => ({
    fetchImpl,
    signAuthorization,
    now: () => 1_800_000_000,
    nonce: () => NONCE,
  });
  const PAYMENT_REQUIRED: [number, unknown] = [402, { status: "payment_required", terms: { to: TREASURY, value: "100000", validForSeconds: 600 } }];

  it("posts the address with the session token", async () => {
    const fetchImpl = respond([200, { status: "not_needed" }]);
    expect(await requestGasTopUp(ADDRESS, "t", signDeps(fetchImpl))).toEqual({ status: "not_needed" });
    expect(fetchImpl).toHaveBeenCalledWith("/api/gas/top-up", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer t" },
      body: JSON.stringify({ address: ADDRESS }),
    });
  });

  it("throws the server's error message", async () => {
    const fetchImpl = respond([429, { error: "Gas top-up limit reached" }]);
    await expect(requestGasTopUp(ADDRESS, "t", signDeps(fetchImpl))).rejects.toThrow("Gas top-up limit reached");
  });

  it("returns the free top-up's charge", async () => {
    const fetchImpl = respond([200, { status: "sent", hash: "0xtop", amountWei: "1", charge: { kind: "free" } }]);
    expect(await requestGasTopUp(ADDRESS, "t", signDeps(fetchImpl))).toEqual({ status: "sent", hash: "0xtop", charge: { kind: "free" } });
  });

  it("signs the charge it is asked for and retries once with the authorization", async () => {
    const fetchImpl = respond(PAYMENT_REQUIRED, [200, { status: "sent", hash: "0xtop", amountWei: "1", charge: { kind: "paid", usdc: "100000" } }]);
    const deps = signDeps(fetchImpl);
    expect(await requestGasTopUp(ADDRESS, "t", deps)).toEqual({ status: "sent", hash: "0xtop", charge: { kind: "paid", usdc: 100000n } });
    expect(deps.signAuthorization).toHaveBeenCalledWith({
      from: ADDRESS,
      to: TREASURY,
      value: 100000n,
      validAfter: 0n,
      validBefore: 1_800_000_600n,
      nonce: NONCE,
    });
    const retry = JSON.parse((fetchImpl.mock.calls[1] as unknown as [string, { body: string }])[1].body);
    expect(retry).toEqual({
      address: ADDRESS,
      signature: "0x5167",
      authorization: { from: ADDRESS, to: TREASURY, value: "100000", validAfter: "0", validBefore: "1800000600", nonce: NONCE },
    });
  });

  it("gives up when payment is asked for twice", async () => {
    const fetchImpl = respond(PAYMENT_REQUIRED, PAYMENT_REQUIRED);
    await expect(requestGasTopUp(ADDRESS, "t", signDeps(fetchImpl))).rejects.toThrow();
  });

  it("does not retry when the user rejects the signature", async () => {
    const fetchImpl = respond(PAYMENT_REQUIRED);
    const reject = vi.fn(async () => Promise.reject(new Error("User rejected the request")));
    await expect(requestGasTopUp(ADDRESS, "t", signDeps(fetchImpl, reject))).rejects.toThrow("User rejected the request");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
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
    const topUp = vi.fn(async () => ({ status: "sent" as const, hash: "0xtop" as Hex, charge: { kind: "free" as const } }));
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

  it("reports what each top-up cost before sending", async () => {
    const { provider } = fakeProvider(0n);
    const order: string[] = [];
    (provider.request as ReturnType<typeof vi.fn>).mockImplementation(async ({ method }: { method: string }) => {
      if (method === "eth_sendTransaction") order.push("send");
      if (method === "eth_getBalance") return toHex(0n);
      if (method === "eth_estimateGas") return toHex(GAS);
      if (method === "eth_gasPrice") return toHex(GAS_PRICE);
      return "0xsent";
    });
    const onTopUp = vi.fn(() => order.push("onTopUp"));
    await send(
      ensureGasTransport({
        provider,
        address: ADDRESS,
        topUp: async () => ({ status: "sent", hash: "0xtop", charge: { kind: "paid", usdc: 100000n } }),
        waitForReceipt: vi.fn(),
        onTopUp,
      }),
    );
    expect(onTopUp).toHaveBeenCalledWith({ kind: "paid", usdc: 100000n });
    expect(order).toEqual(["onTopUp", "send"]);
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
      send(ensureGasTransport({ provider, address: ADDRESS, topUp: async () => ({ status: "sent", hash: "0xtop", charge: { kind: "free" } }), waitForReceipt })),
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
    expect(transportKind({ pimlico: false, gasDrip: false })).toBe("direct");
  });

  it("tops up gas when the drip is on", () => {
    expect(transportKind({ pimlico: false, gasDrip: true })).toBe("drip");
  });

  it("prefers Pimlico sponsorship, with the drip as its fallback", () => {
    expect(transportKind({ pimlico: true, gasDrip: true })).toBe("pimlico");
  });
});


