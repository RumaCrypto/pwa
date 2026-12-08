import { describe, expect, it, vi } from "vitest";
import { USDC_BASE_ASSET_ID, type IntentsToken } from "../networks";
import { buildWithdrawQuoteRequest, buildQuoteRequest } from "../quote";
import { buildConversionQuoteRequest, checkConversionRequest, isConversionBody } from "./quote";

const NOW = new Date("2026-10-04T12:00:00Z");
const OWNER = "0x1111111111111111111111111111111111111111" as const;
const ARB_USDC = "0xaf88d065e77c8cc2239327c5edb3a432268e5831";
const TOKENS: IntentsToken[] = [
  { assetId: "nep141:arb-usdc", blockchain: "arb", symbol: "USDC", decimals: 6, price: 1, contractAddress: ARB_USDC },
  { assetId: "nep141:eth-usdc", blockchain: "eth", symbol: "USDC", decimals: 6, price: 1, contractAddress: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" },
  { assetId: "nep141:tron-usdt", blockchain: "tron", symbol: "USDT", decimals: 6, price: 1, contractAddress: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t" },
];
const conversion = (assetId = "nep141:arb-usdc", dry = false) => buildConversionQuoteRequest({ assetId, amount: 5_000_000n, owner: OWNER, dry, now: NOW });
const deps = (o: Partial<Parameters<typeof checkConversionRequest>[1]> = {}) => ({
  userId: "did:privy:1",
  dry: false,
  tokens: async () => TOKENS,
  ownsWallet: vi.fn(async () => true),
  now: NOW,
  enabled: true,
  ...o,
});

describe("buildConversionQuoteRequest", () => {
  it("pays and refunds the owner on the origin chain, into USDC on Base", () => {
    const r = conversion();
    expect(r.recipient).toBe(OWNER);
    expect(r.refundTo).toBe(OWNER);
    expect(r.refundType).toBe("ORIGIN_CHAIN");
    expect(r.destinationAsset).toBe(USDC_BASE_ASSET_ID);
    expect(r.swapType).toBe("EXACT_INPUT");
  });
});

describe("isConversionBody", () => {
  it("is true for a conversion", () => expect(isConversionBody(conversion())).toBe(true));
  it("is false for a withdrawal", () => {
    const w = buildWithdrawQuoteRequest({
      asset: { assetId: "nep141:eth-usdc", symbol: "USDC", decimals: 6, priceUsd: 1, network: "eth", contractAddress: null } as never,
      amount: 1n,
      recipient: "0x000000000000000000000000000000000000dEaD",
      refundTo: OWNER,
      dry: false,
      now: NOW,
    });
    expect(isConversionBody(w)).toBe(false);
  });
  it("is false for an old deposit refunded through INTENTS", () => {
    const d = buildQuoteRequest({
      asset: { assetId: "nep141:arb-usdc" } as never,
      amount: 1n,
      recipient: OWNER,
      refund: { type: "INTENTS" },
      now: NOW,
    });
    expect(isConversionBody(d)).toBe(false);
  });
});

describe("checkConversionRequest", () => {
  it("needs a signed-in caller", async () => {
    expect(await checkConversionRequest(conversion(), deps({ userId: null }))).toMatchObject({ ok: false, status: 401 });
  });
  it("answers 503 with the flag off", async () => {
    expect(await checkConversionRequest(conversion(), deps({ enabled: false }))).toMatchObject({ ok: false, status: 503 });
  });
  it("rejects recipient different from refundTo", async () => {
    const b = { ...conversion(), refundTo: "0x2222222222222222222222222222222222222222" };
    expect(await checkConversionRequest(b, deps())).toMatchObject({ ok: false, status: 400 });
  });
  it("rejects an origin outside the supported networks, and takes Ethereum's", async () => {
    expect(await checkConversionRequest(conversion("nep141:tron-usdt"), deps())).toMatchObject({ ok: false, status: 400 });
    expect(await checkConversionRequest(conversion("nep141:eth-usdc"), deps())).toMatchObject({ ok: true });
  });
  it("rejects a dry flag that does not match the route", async () => {
    expect(await checkConversionRequest(conversion("nep141:arb-usdc", true), deps())).toMatchObject({ ok: false, status: 400 });
  });
  it("accepts a dry quote on the dry route", async () => {
    expect(await checkConversionRequest(conversion("nep141:arb-usdc", true), deps({ dry: true }))).toMatchObject({ ok: true });
  });
  it("answers 403 when the wallet is not the caller's", async () => {
    expect(await checkConversionRequest(conversion(), deps({ ownsWallet: async () => false }))).toMatchObject({ ok: false, status: 403 });
  });
  it("passes a valid conversion as a fresh object without extra fields", async () => {
    const input = { ...conversion(), appFees: [{ recipient: "x", fee: 9999 }] };
    const result = await checkConversionRequest(input, deps());
    expect(result).toEqual({ ok: true, request: conversion() });
    expect((result as { request: object }).request).not.toBe(input);
    expect(result).not.toHaveProperty("request.appFees");
  });
});
