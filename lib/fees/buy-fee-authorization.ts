import { encodeFunctionData, isAddress, isHex, parseAbi, type Address, type Hex } from "viem";
import { USDC_ADDRESS_BASE } from "@/lib/usdc";

/**
 * A buy order's fee is paid with an EIP-3009 `transferWithAuthorization`: the
 * user signs it before the order is placed and Ruma's server submits it once
 * the order completes. The signature fixes the payer, the treasury, the exact
 * amount, a one-time nonce and an expiry, so it can be used for nothing else.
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

/** How long the user's authorization lasts: well past a buy order's 40 minutes. */
export const BUY_FEE_VALIDITY_S = 24 * 3600;
/** The server refuses one that would expire sooner, leaving the sweep time to retry. */
const MIN_REMAINING_S = 20 * 3600;

export interface TransferAuthorization {
  from: Address;
  to: Address;
  value: bigint;
  validAfter: bigint;
  validBefore: bigint;
  nonce: Hex;
}

export type SignedAuthorization = TransferAuthorization & { signature: Hex };

/** `validAfter` is 0: a device clock running ahead would otherwise make it "not valid yet". */
export function buildBuyFeeAuthorization(input: { from: Address; treasury: Address; value: bigint; nowSeconds: number; nonce: Hex }): TransferAuthorization {
  return {
    from: input.from,
    to: input.treasury,
    value: input.value,
    validAfter: 0n,
    validBefore: BigInt(input.nowSeconds + BUY_FEE_VALIDITY_S),
    nonce: input.nonce,
  };
}

/** What the user signs: viem's typed data for the authorization. */
export function buyFeeTypedData(auth: TransferAuthorization) {
  return {
    domain: USDC_EIP712_DOMAIN,
    types: TRANSFER_WITH_AUTHORIZATION_TYPES,
    primaryType: "TransferWithAuthorization" as const,
    message: auth,
  };
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The first thing wrong with an authorization against the fee the server expects, or null. */
export function buyFeeProblem(
  auth: TransferAuthorization,
  expected: { from: Address; treasury: Address; value: bigint; nowSeconds: number },
): string | null {
  const now = BigInt(expected.nowSeconds);
  if (!same(auth.from, expected.from)) return "wrong from";
  if (!same(auth.to, expected.treasury)) return "wrong to";
  if (auth.value !== expected.value) return "wrong amount";
  if (auth.validAfter > now) return "not valid yet";
  if (auth.validBefore < now + BigInt(MIN_REMAINING_S)) return "expires too soon";
  return null;
}

const decimal = (value: unknown): bigint | null => (typeof value === "string" && /^\d+$/.test(value) ? BigInt(value) : null);

/** Reads the JSON form (amounts as decimal strings) with its signature; null if anything is malformed. */
export function parseSignedAuthorization(raw: unknown): SignedAuthorization | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const value = decimal(r.value);
  const validAfter = decimal(r.validAfter);
  const validBefore = decimal(r.validBefore);
  if (typeof r.from !== "string" || !isAddress(r.from)) return null;
  if (typeof r.to !== "string" || !isAddress(r.to)) return null;
  if (value === null || validAfter === null || validBefore === null) return null;
  if (typeof r.nonce !== "string" || !isHex(r.nonce) || r.nonce.length !== 66) return null;
  if (typeof r.signature !== "string" || !isHex(r.signature) || r.signature.length < 132) return null;
  return { from: r.from, to: r.to, value, validAfter, validBefore, nonce: r.nonce, signature: r.signature };
}

/** The JSON form, for requests and storage. */
export function serializeSignedAuthorization(auth: SignedAuthorization): Record<string, string> {
  return {
    from: auth.from,
    to: auth.to,
    value: auth.value.toString(),
    validAfter: auth.validAfter.toString(),
    validBefore: auth.validBefore.toString(),
    nonce: auth.nonce,
    signature: auth.signature,
  };
}

export const TRANSFER_WITH_AUTHORIZATION_ABI = parseAbi([
  "function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, bytes signature)",
]);

/** The USDC call that spends the authorization. */
export function transferWithAuthorizationData(auth: SignedAuthorization): Hex {
  return encodeFunctionData({
    abi: TRANSFER_WITH_AUTHORIZATION_ABI,
    functionName: "transferWithAuthorization",
    args: [auth.from, auth.to, auth.value, auth.validAfter, auth.validBefore, auth.nonce, auth.signature],
  });
}
