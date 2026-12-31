import { base58 } from "@scure/base";
import { bytesToHex, encodeAbiParameters, hexToBytes, keccak256, stringToHex, type Address, type Hex } from "viem";

export interface LinkFields {
  address: Address;
  units: bigint;
  name: string;
  salt: Hex;
}

const FIELDS = [
  { type: "string" },
  { type: "address" },
  { type: "uint256" },
  { type: "string" },
  { type: "bytes32" },
] as const;

/** The id summarizes the link's data, so altered data no longer matches its URL. */
export function linkIdFor({ address, units, name, salt }: LinkFields): string {
  const encoded = encodeAbiParameters(FIELDS, ["ruma:link-id:v1", address, units, name.normalize("NFC"), salt]);
  const digest = hexToBytes(keccak256(encoded)).slice(0, 16);
  return base58.encode(digest).padStart(22, "1");
}

export function isLinkId(value: unknown): value is string {
  return typeof value === "string" && /^[1-9A-HJ-NP-Za-km-z]{22}$/.test(value);
}

export function matchesLinkId(id: string, fields: LinkFields): boolean {
  try {
    return linkIdFor(fields) === id;
  } catch {
    // Data viem can't encode was never fingerprinted.
    return false;
  }
}

/** The USDC authorization nonce: one transfer per wallet and link. */
export function linkNonce(id: string): Hex {
  return keccak256(stringToHex(`ruma:link:v1:${id}`));
}

export function newSalt(): Hex {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
}
