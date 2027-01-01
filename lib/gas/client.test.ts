import { describe, expect, it, vi } from "vitest";
import { toHex, type Address, type EIP1193Provider } from "viem";
import { WouldRevert, gasPrecheck, isShortOfGas } from "./client";

const ADDRESS = "0x65a1501669943F82A8FFf66AE419CBfF03934ba5" as Address;
const TX = { to: "0x4cad6eC90e65baBec9335cAd728DDC610c316368", data: "0x1dc46885", value: "0x0" } as const;
const GAS = 1_500_000n;
const GAS_PRICE = 7_000_000n; // needs 42000000000000 wei with the ×4 margin

function fakeProvider(balance: bigint, overrides: Record<string, () => unknown> = {}) {
  return {
    request: vi.fn(async ({ method }: { method: string }) => {
      if (overrides[method]) return overrides[method]();
      if (method === "eth_getBalance") return toHex(balance);
      if (method === "eth_estimateGas") return toHex(GAS);
      if (method === "eth_gasPrice") return toHex(GAS_PRICE);
      return null;
    }),
  } as unknown as EIP1193Provider;
}

describe("isShortOfGas", () => {
  it("is false when the wallet can pay", async () => {
    expect(await isShortOfGas(fakeProvider(42000000000000n), ADDRESS, TX)).toBe(false);
  });

  it("sends a balance that only covers twice the gas price through Pimlico", async () => {
    // The case that failed: enough for estimate × gasPrice × 2, but not for the
    // gasLimit × maxFeePerGas the wallet reserves.
    expect(await isShortOfGas(fakeProvider(GAS * GAS_PRICE * 2n), ADDRESS, TX)).toBe(true);
  });

  it("is true when the wallet cannot pay", async () => {
    expect(await isShortOfGas(fakeProvider(0n), ADDRESS, TX)).toBe(true);
  });

  it("throws for a transaction whose estimate says it would revert", async () => {
    const provider = fakeProvider(0n, {
      eth_estimateGas: () => {
        throw Object.assign(new Error("execution reverted: BuyOrderAmountExceedsLimit"), { code: 3 });
      },
    });
    const error = await isShortOfGas(provider, ADDRESS, TX).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(WouldRevert);
    expect((error as Error).message).toBe("This transaction would fail on-chain, so it was not sent");
    expect(String((error as Error).cause)).toMatch(/BuyOrderAmountExceedsLimit/);
  });

  it("is false when the estimate fails for a reason other than a revert", async () => {
    const provider = fakeProvider(0n, {
      eth_estimateGas: () => {
        throw new Error("fetch failed");
      },
    });
    expect(await isShortOfGas(provider, ADDRESS, TX)).toBe(false);
  });

  it("counts the transaction's own value on top of its gas", async () => {
    // covers the gas alone
    expect(await isShortOfGas(fakeProvider(42000000000000n), ADDRESS, { ...TX, value: toHex(1n) })).toBe(true);
  });

  it("uses the gas limit the caller set when it is above the estimate", async () => {
    // covers the 1.5M estimate, not a 2.1M limit
    expect(await isShortOfGas(fakeProvider(42000000000000n), ADDRESS, { ...TX, gas: toHex(2_100_000n) })).toBe(true);
  });
});

describe("gasPrecheck", () => {
  it("leaves a flow's own gas check in charge when Pimlico is off", async () => {
    expect(await gasPrecheck(false, async () => false)).toBe(false);
  });

  it("passes without asking when Pimlico pays the gas", async () => {
    const check = vi.fn(async () => false);
    expect(await gasPrecheck(true, check)).toBe(true);
    expect(check).not.toHaveBeenCalled();
  });
});
