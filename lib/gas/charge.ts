import { isAddress, isHex, type Address, type Hex } from "viem";
import { USDC_ADDRESS_BASE } from "@/lib/usdc";

/**
 * After a user's free top-up, each gas top-up is paid in USDC with an EIP-3009
 * `transferWithAuthorization`: the user signs (no gas needed) and the server
 * submits it, so a wallet with 0 ETH can still pay. Base's USDC domain:
 */
export const USDC_EIP712_DOMAIN = {
  name: "USD Coin",
  version: "2",
  chainId: 8453,
  verifyingContract: USDC_ADDRESS_BASE,
} as const;

export const TRANSFER_WITH_AUTHORIZATION_TYPES = {
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
} as const;

export interface ChargeConfig {
  /** 6-decimal USDC per paid top-up. */
  priceUsdc: bigint;
  /** Where charges go; null means paid top-ups are not configured. */
  treasury: Address | null;
}

export interface TransferAuthorization {
  from: Address;
  to: Address;
  value: bigint;
  validAfter: bigint;
  validBefore: bigint;
  nonce: Hex;
}

/** What a 402 tells the client to sign. */
export interface ChargeTerms {
  to: Address;
  /** 6-decimal USDC, as a decimal string. */
  value: string;
  validForSeconds: number;
}

const DEFAULT_PRICE_CENTS = 10n;
const CENTS_TO_USDC = 10_000n;
const MIN_REMAINING_S = 60;
const MAX_WINDOW_S = 900;
export const CHARGE_WINDOW_S = 600;

export function readChargeConfig(env: Record<string, string | undefined> = process.env): ChargeConfig {
  const rawCents = env.GAS_DRIP_CHARGE_USD_CENTS?.trim();
  const cents = rawCents && /^\d+$/.test(rawCents) && BigInt(rawCents) > 0n ? BigInt(rawCents) : DEFAULT_PRICE_CENTS;
  const treasury = env.NEXT_PUBLIC_RUMA_TREASURY_ADDRESS?.trim();
  return { priceUsdc: cents * CENTS_TO_USDC, treasury: treasury && isAddress(treasury) ? (treasury as Address) : null };
}

export function chargeTerms(config: ChargeConfig & { treasury: Address }): ChargeTerms {
  return { to: config.treasury, value: config.priceUsdc.toString(), validForSeconds: CHARGE_WINDOW_S };
}

/**
 * `validAfter` is 0: a device clock running ahead would otherwise make the
 * authorization "not valid yet" for the server and for USDC. The random nonce
 * and the bounded `validBefore` already limit replay.
 */
export function buildAuthorization(terms: ChargeTerms, from: Address, nowSeconds: number, nonce: Hex): TransferAuthorization {
  return {
    from,
    to: terms.to,
    value: BigInt(terms.value),
    validAfter: 0n,
    validBefore: BigInt(nowSeconds + terms.validForSeconds),
    nonce,
  };
}

const sameAddress = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The first thing wrong with an authorization against what the server charges, or null. Checked before any gas is spent. */
export function authorizationProblem(
  auth: TransferAuthorization,
  expected: { from: Address; config: ChargeConfig; nowSeconds: number },
): string | null {
  const { from, config, nowSeconds } = expected;
  const now = BigInt(nowSeconds);
  if (!config.treasury) return "charging is not configured";
  if (!sameAddress(auth.to, config.treasury)) return "wrong recipient";
  if (auth.value !== config.priceUsdc) return "wrong amount";
  if (!sameAddress(auth.from, from)) return "wrong payer";
  if (auth.validAfter > now) return "not valid yet";
  if (auth.validBefore < now + BigInt(MIN_REMAINING_S)) return "expires too soon";
  if (auth.validBefore > now + BigInt(MAX_WINDOW_S)) return "valid for too long";
  return null;
}

const decimal = (value: unknown): bigint | null => (typeof value === "string" && /^\d+$/.test(value) ? BigInt(value) : null);

/** Reads the JSON form (`value`, `validAfter`, `validBefore` as decimal strings); null if anything is malformed. */
export function parseAuthorization(raw: unknown): TransferAuthorization | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const value = decimal(r.value);
  const validAfter = decimal(r.validAfter);
  const validBefore = decimal(r.validBefore);
  if (typeof r.from !== "string" || !isAddress(r.from)) return null;
  if (typeof r.to !== "string" || !isAddress(r.to)) return null;
  if (value === null || validAfter === null || validBefore === null) return null;
  if (typeof r.nonce !== "string" || !isHex(r.nonce) || r.nonce.length !== 66) return null;
  return { from: r.from as Address, to: r.to as Address, value, validAfter, validBefore, nonce: r.nonce };
}

/** The JSON `eth_signTypedData_v4` takes for an authorization (bigints as decimal strings). */
export function chargeTypedDataJson(auth: TransferAuthorization): string {
  return JSON.stringify({
    types: {
      EIP712Domain: [
        { name: "name", type: "string" },
        { name: "version", type: "string" },
        { name: "chainId", type: "uint256" },
        { name: "verifyingContract", type: "address" },
      ],
      ...TRANSFER_WITH_AUTHORIZATION_TYPES,
    },
    primaryType: "TransferWithAuthorization",
    domain: USDC_EIP712_DOMAIN,
    message: {
      ...auth,
      value: auth.value.toString(),
      validAfter: auth.validAfter.toString(),
      validBefore: auth.validBefore.toString(),
    },
  });
}
