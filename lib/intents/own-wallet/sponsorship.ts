import { isAddress, type Address } from "viem";
import type { Sponsorship } from "./balances";
import type { OwnWalletNetwork } from "./config";

/** The tokens /api/aa/rpc sponsors on `network`; none when it cannot say. */
export async function fetchSponsoredTokens(
  network: OwnWalletNetwork,
  accessToken: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<Address[]> {
  try {
    const response = await fetchImpl(`/api/aa/rpc?network=${network}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken ?? ""}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ruma_getSponsoredTokens" }),
    });
    const tokens = ((await response.json()) as { result?: { tokens?: unknown } } | null)?.result?.tokens;
    return Array.isArray(tokens) ? tokens.filter((t): t is Address => typeof t === "string" && isAddress(t)) : [];
  } catch (err) {
    console.error(`Failed to read ${network} sponsorship`, err);
    return [];
  }
}

/** Arbitrum and Optimism; a failure leaves that network's other tokens "review", never a dead-end "Convertir". Ethereum is never sponsored. */
export async function fetchSponsorship(accessToken: string | null, fetchImpl: typeof fetch = fetch): Promise<Sponsorship> {
  const [arb, op] = await Promise.all([fetchSponsoredTokens("arb", accessToken, fetchImpl), fetchSponsoredTokens("op", accessToken, fetchImpl)]);
  return { eth: [], arb, op };
}
