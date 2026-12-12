import { isAddress, type Address } from "viem";

import { isSocialPlatform, socialContextMessage, type SocialPlatform } from "./social";

const LOCALES = new Set(["es", "en", "pt"]);

export interface MintParams {
  platform: SocialPlatform;
  address: Address;
  message: string;
  locale: string | undefined;
}

export interface ReclaimSessionDeps {
  /** Builds the signed proof request and serializes it; only this side ever sees the secret. */
  mint: (params: MintParams) => Promise<string>;
  /** Null when auth is off (local work): any address is then accepted. */
  ownsWallet: ((userId: string, address: string) => Promise<boolean>) | null;
}

type Result = { status: number; body: { config: string } | { error: string } };

/**
 * Mints a Reclaim proof request bound to the caller's wallet: the proof's
 * context carries that address, which is what the Reputation Manager checks
 * the submitting wallet against.
 */
export async function createReclaimSession(body: unknown, userId: string | null, deps: ReclaimSessionDeps): Promise<Result> {
  const input = (body ?? {}) as { platform?: unknown; address?: unknown; locale?: unknown };
  if (!isSocialPlatform(input.platform)) return { status: 400, body: { error: "Unknown platform" } };
  if (typeof input.address !== "string" || !isAddress(input.address)) return { status: 400, body: { error: "Invalid address" } };
  const locale = typeof input.locale === "string" && LOCALES.has(input.locale) ? input.locale : undefined;

  if (userId && deps.ownsWallet && !(await deps.ownsWallet(userId, input.address))) {
    return { status: 403, body: { error: "That wallet is not yours" } };
  }

  try {
    const config = await deps.mint({
      platform: input.platform,
      address: input.address,
      message: socialContextMessage(input.platform),
      locale,
    });
    return { status: 200, body: { config } };
  } catch (err) {
    console.error("Reclaim session could not be created", err instanceof Error ? err.message : "unknown");
    return { status: 502, body: { error: "Could not start the verification" } };
  }
}
