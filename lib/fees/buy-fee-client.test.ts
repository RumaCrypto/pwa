import { describe, expect, it, vi } from "vitest";
import type { Address, Hex } from "viem";
import { fromMinor } from "@/lib/money/money";
import { parseSignedAuthorization } from "./buy-fee-authorization";
import { collectBuyFeeNow, placeWithBuyFee, registerBuyFeeAuth } from "./buy-fee-client";
import type { RampFee } from "./ramp-fee";

const FROM = "0x1111111111111111111111111111111111111111" as Address;
const TREASURY = "0x2222222222222222222222222222222222222222" as Address;
const SIG = `0x${"ab".repeat(65)}` as Hex;
const NONCE = `0x${"01".repeat(32)}` as Hex;
const ON: RampFee = { enabled: true, bps: 50, minCents: 10n, treasury: TREASURY };

function setup(overrides: { sign?: () => Promise<Hex>; register?: () => Promise<boolean> } = {}) {
  const calls: string[] = [];
  const sign = vi.fn(overrides.sign ?? (async () => (calls.push("sign"), SIG)));
  const place = vi.fn(async () => (calls.push("place"), { orderId: 7n }));
  const register = vi.fn(overrides.register ?? (async () => (calls.push("register"), true)));
  return { calls, sign, place, register };
}

describe("placeWithBuyFee", () => {
  const base = { fee: fromMinor(50n, "USD"), from: FROM, config: ON, nowSeconds: 1_000, nonce: NONCE };

  it("signs, then places, then registers", async () => {
    const { calls, sign, place, register } = setup();
    const result = await placeWithBuyFee({ ...base, sign, place, register });

    expect(calls).toEqual(["sign", "place", "register"]);
    expect(result.buyFee?.registered).toBe(true);
    const auth = parseSignedAuthorization(result.buyFee?.auth);
    expect(auth).toMatchObject({ from: FROM, to: TREASURY, value: 500_000n, validBefore: 87_400n, nonce: NONCE, signature: SIG });
    expect(register).toHaveBeenCalledWith(7n, result.buyFee?.auth);
  });

  it("places no order when the signature is rejected", async () => {
    const { place, register } = setup();
    const sign = vi.fn(async () => {
      throw new Error("User rejected");
    });
    await expect(placeWithBuyFee({ ...base, sign, place, register })).rejects.toThrow("User rejected");
    expect(place).not.toHaveBeenCalled();
  });

  it("keeps the order with registered false when the server is unreachable", async () => {
    const { sign, place } = setup();
    const register = vi.fn(async () => {
      throw new Error("offline");
    });
    const result = await placeWithBuyFee({ ...base, sign, place, register });
    expect(result.placed.orderId).toBe(7n);
    expect(result.buyFee?.registered).toBe(false);
  });

  it("neither signs nor registers without a fee", async () => {
    const { sign, place, register } = setup();
    const result = await placeWithBuyFee({ ...base, fee: fromMinor(0n, "USD"), sign, place, register });
    expect(result.buyFee).toBeUndefined();
    expect(sign).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
  });

  it("neither signs nor registers with fees off", async () => {
    const { sign, place, register } = setup();
    const result = await placeWithBuyFee({ ...base, config: { ...ON, enabled: false }, sign, place, register });
    expect(result.buyFee).toBeUndefined();
    expect(sign).not.toHaveBeenCalled();
  });

  it("refuses to place without a signer when a fee is due", async () => {
    const { place, register } = setup();
    await expect(placeWithBuyFee({ ...base, sign: null, place, register })).rejects.toThrow();
    expect(place).not.toHaveBeenCalled();
  });
});

describe("server calls", () => {
  const token = async () => "tok";

  it("registers with the session token and counts 409 as registered", async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 409 }));
    expect(await registerBuyFeeAuth(7n, { a: "b" }, token, fetcher)).toBe(true);
    const [path, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe("/api/fees/buy");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    expect(JSON.parse(init.body as string)).toEqual({ orderId: "7", auth: { a: "b" } });
  });

  it("reports a rejected registration as not registered", async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 400 }));
    expect(await registerBuyFeeAuth(7n, {}, token, fetcher)).toBe(false);
  });

  it("returns the collect outcome, or null on failure", async () => {
    const ok = vi.fn(async () => Response.json({ outcome: "collected" }));
    expect(await collectBuyFeeNow(7n, token, ok)).toBe("collected");
    const down = vi.fn(async () => new Response(null, { status: 503 }));
    expect(await collectBuyFeeNow(7n, token, down)).toBeNull();
  });
});
