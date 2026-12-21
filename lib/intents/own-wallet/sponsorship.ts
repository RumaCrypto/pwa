import { isAddress, type Address } from "viem";
import type { Sponsorship } from "./balances";
import type { OwnWalletNetwork } from "./config";

/** The tokens /api/aa/rpc sponsors on `network`; null when it cannot say. */
async function readSponsoredTokens(network: OwnWalletNetwork, accessToken: string | null, fetchImpl: typeof fetch): Promise<Address[] | null> {
  try {
    const response = await fetchImpl(`/api/aa/rpc?network=${network}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken ?? ""}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ruma_getSponsoredTokens" }),
    });
    const tokens = ((await response.json()) as { result?: { tokens?: unknown } } | null)?.result?.tokens;
    return Array.isArray(tokens) ? tokens.filter((t): t is Address => typeof t === "string" && isAddress(t)) : null;
  } catch (err) {
    console.error(`Failed to read ${network} sponsorship`, err);
    return null;
  }
}

async function readSponsorship(accessToken: string | null, fetchImpl: typeof fetch): Promise<{ sponsorship: Sponsorship; complete: boolean }> {
  const [arb, op, bsc] = await Promise.all((["arb", "op", "bsc"] as const).map((network) => readSponsoredTokens(network, accessToken, fetchImpl)));
  return { sponsorship: { eth: [], arb: arb ?? [], op: op ?? [], bsc: bsc ?? [] }, complete: arb !== null && op !== null && bsc !== null };
}

/** Every network but Ethereum, which is never sponsored; a failure leaves that network's other tokens "review", never a dead-end "Convertir". */
export async function fetchSponsorship(accessToken: string | null, fetchImpl: typeof fetch = fetch): Promise<Sponsorship> {
  return (await readSponsorship(accessToken, fetchImpl)).sponsorship;
}

/** It changes only with a deploy (policy and token list), so minutes are plenty. */
export const SPONSORSHIP_TTL_MS = 10 * 60_000;

let cached: { value: Sponsorship; expires: number } | null = null;
let pending: Promise<Sponsorship> | null = null;

/** The kept answer while fresh, else null. */
export function cachedSponsorship(now: number = Date.now()): Sponsorship | null {
  return cached && now < cached.expires ? cached.value : null;
}

/**
 * fetchSponsorship once per SPONSORSHIP_TTL_MS app-wide: every screen (banner,
 * history, address, Convertir) and every re-render shares it, and callers at
 * the same time share one request. An incomplete answer is used but not kept.
 */
export function loadSponsorship(
  getToken: () => Promise<string | null>,
  opts: { fetchImpl?: typeof fetch; now?: () => number } = {},
): Promise<Sponsorship> {
  const now = opts.now ?? Date.now;
  const fresh = cachedSponsorship(now());
  if (fresh) return Promise.resolve(fresh);
  if (pending) return pending;
  const fetchImpl = opts.fetchImpl ?? fetch;
  pending = getToken()
    .catch(() => null)
    .then((token) => readSponsorship(token, fetchImpl))
    .then(({ sponsorship, complete }) => {
      if (complete) cached = { value: sponsorship, expires: now() + SPONSORSHIP_TTL_MS };
      return sponsorship;
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}

/** Test-only reset of the cache above. */
export function resetSponsorshipCache(): void {
  cached = null;
  pending = null;
}
