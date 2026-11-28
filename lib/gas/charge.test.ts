import { describe, expect, it } from "vitest";
import type { Address, Hex } from "viem";
import { authorizationProblem, buildAuthorization, chargeTypedDataJson, parseAuthorization, readChargeConfig, type TransferAuthorization } from "./charge";

const T = "0x1111111111111111111111111111111111111111" as Address;
const U = "0x65a1501669943F82A8FFf66AE419CBfF03934ba5" as Address;
const N = `0x${"ab".repeat(32)}` as Hex;
const now = 1_800_000_000;
const config = { priceUsdc: 100000n, treasury: T };
const terms = { to: T, value: "100000", validForSeconds: 600 };
const good = (): TransferAuthorization => buildAuthorization(terms, U, now, N);

describe("readChargeConfig", () => {
  it("charges US$0.10 and has no treasury by default", () => {
    expect(readChargeConfig({})).toEqual({ priceUsdc: 100000n, treasury: null });
  });

  it("reads the price and Ruma's treasury from the environment", () => {
    expect(readChargeConfig({ GAS_DRIP_CHARGE_USD_CENTS: "12", NEXT_PUBLIC_RUMA_TREASURY_ADDRESS: T })).toEqual({ priceUsdc: 120000n, treasury: T });
  });

  it("ignores an invalid price or treasury", () => {
    expect(readChargeConfig({ GAS_DRIP_CHARGE_USD_CENTS: "-1", NEXT_PUBLIC_RUMA_TREASURY_ADDRESS: "nope" })).toEqual({ priceUsdc: 100000n, treasury: null });
  });
});

describe("buildAuthorization", () => {
  it("is valid from a few seconds ago until the terms' window ends", () => {
    expect(good()).toEqual({ from: U, to: T, value: 100000n, validAfter: 1_799_999_995n, validBefore: 1_800_000_600n, nonce: N });
  });
});

describe("authorizationProblem", () => {
  const check = (auth: TransferAuthorization, overrides: Partial<{ from: Address; config: typeof config | { priceUsdc: bigint; treasury: null } }> = {}) =>
    authorizationProblem(auth, { from: U, config, nowSeconds: now, ...overrides });

  it("accepts an authorization built from the terms", () => {
    expect(check(good())).toBeNull();
  });

  it("rejects a different recipient", () => {
    expect(check({ ...good(), to: U })).toBe("wrong recipient");
  });

  it("rejects any amount but the exact price", () => {
    expect(check({ ...good(), value: 99999n })).toBe("wrong amount");
    expect(check({ ...good(), value: 100001n })).toBe("wrong amount");
  });

  it("rejects an authorization from another wallet", () => {
    expect(check(good(), { from: T })).toBe("wrong payer");
  });

  it("rejects windows that end too soon, last too long, or have not started", () => {
    expect(check({ ...good(), validBefore: BigInt(now + 30) })).toBe("expires too soon");
    expect(check({ ...good(), validBefore: BigInt(now + 901) })).toBe("valid for too long");
    expect(check({ ...good(), validAfter: BigInt(now + 10) })).toBe("not valid yet");
  });

  it("refuses when charging has no treasury", () => {
    expect(check(good(), { config: { priceUsdc: 100000n, treasury: null } })).toBe("charging is not configured");
  });
});

describe("parseAuthorization", () => {
  const raw = { from: U, to: T, value: "100000", validAfter: "1799999995", validBefore: "1800000600", nonce: N };

  it("reads decimal strings into bigints", () => {
    expect(parseAuthorization(raw)).toEqual(good());
  });

  it("rejects malformed input", () => {
    expect(parseAuthorization({ ...raw, value: "abc" })).toBeNull();
    expect(parseAuthorization({ ...raw, nonce: undefined })).toBeNull();
    expect(parseAuthorization({ ...raw, from: "nope" })).toBeNull();
    expect(parseAuthorization(null)).toBeNull();
  });
});

describe("chargeTypedDataJson", () => {
  it("is the EIP-712 payload for eth_signTypedData_v4, with the USDC domain and amounts as decimal strings", () => {
    const parsed = JSON.parse(chargeTypedDataJson(good()));
    expect(parsed.primaryType).toBe("TransferWithAuthorization");
    expect(parsed.domain).toEqual({ name: "USD Coin", version: "2", chainId: 8453, verifyingContract: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" });
    expect(parsed.types.EIP712Domain.map((f: { name: string }) => f.name)).toEqual(["name", "version", "chainId", "verifyingContract"]);
    expect(parsed.message).toEqual({ from: U, to: T, value: "100000", validAfter: "1799999995", validBefore: "1800000600", nonce: N });
  });
});
