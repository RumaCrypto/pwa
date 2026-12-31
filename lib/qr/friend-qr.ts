import { getAddress, isAddress } from "viem";
import { fromMinor, type Money } from "@/lib/money/money";
import { isLinkId } from "@/lib/links/fingerprint";
import { USDC_ADDRESS_BASE } from "@/lib/usdc";

const BASE_CHAIN_ID = 8453;
/** USDC units (6 decimals) per USD cent. */
const UNITS_PER_CENT = 10_000n;

export type FriendQr = { ok: true; address: `0x${string}`; amount: Money | null } | { ok: false };

/** EIP-681 transfer of USDC on Base to `address`, with the amount when set. */
export function encodeFriendQr(address: string, amount?: Money | null): string {
  const base = `ethereum:${USDC_ADDRESS_BASE}@${BASE_CHAIN_ID}/transfer?address=${getAddress(address)}`;
  return amount && amount.amount > 0n ? `${base}&uint256=${amount.amount * UNITS_PER_CENT}` : base;
}

const URI = /^ethereum:(0x[0-9a-f]{40})@(\d+)\/transfer\?(.*)$/i;
const NO = { ok: false } as const;

/** Reads an EIP-681 USDC-on-Base transfer or a bare address; anything else is refused. */
export function parseFriendQr(raw: string): FriendQr {
  const text = raw.trim();
  if (isAddress(text, { strict: true })) return { ok: true, address: getAddress(text), amount: null };

  const match = URI.exec(text);
  if (!match) return NO;
  const [, token, chain, query] = match;
  if (token.toLowerCase() !== USDC_ADDRESS_BASE.toLowerCase() || Number(chain) !== BASE_CHAIN_ID) return NO;

  const params = new URLSearchParams(query);
  const to = params.get("address") ?? "";
  if (!isAddress(to, { strict: true })) return NO;

  const units = params.get("uint256");
  let amount: Money | null = null;
  if (units !== null) {
    const parsed = parseUnits(units);
    if (parsed === null) return NO;
    const cents = parsed / UNITS_PER_CENT;
    amount = cents > 0n ? fromMinor(cents, "USD") : null;
  }
  return { ok: true, address: getAddress(to), amount };
}

/** A whole number, optionally in `2e7` form as MetaMask writes it. */
function parseUnits(value: string): bigint | null {
  const match = /^(\d+)(?:e(\d+))?$/i.exec(value);
  if (!match) return null;
  return BigInt(match[1]) * 10n ** BigInt(match[2] ?? 0);
}

/** The id in a request link of this app. The rest of the URL is dropped: apps add their own query or slash. */
export function parseLinkQr(raw: string, origin: string): string | null {
  try {
    const url = new URL(raw.trim());
    const id = url.origin === origin && /^\/p\/([^/]+)\/?$/.exec(url.pathname)?.[1];
    return isLinkId(id) ? id : null;
  } catch {
    return null;
  }
}
