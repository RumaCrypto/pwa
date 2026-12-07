import "server-only";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { paraJwksUrl } from "@/lib/auth/para-config";
import { sessionCheckFailure } from "./guard";
import { walletsFromClaims, type SessionWallet } from "./wallets";

/** Para signs with keys it publishes; jose caches them and refetches on an unknown `kid`. */
let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;

/** Whether the server can check Para sessions at all. */
export function paraSessionConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.NEXT_PUBLIC_PARA_API_KEY && env.PARA_JWT_AUDIENCE);
}

/**
 * Verifies a session token from `para.issueJwt()`: Para's signature, expiry,
 * and that it was issued for Ruma's API key (`aud`), since every Para app's
 * tokens are signed with the same keys. The wallets come from the token, so
 * ownership checks need no call to Para.
 */
export async function verifyParaToken(token: string): Promise<{ userId: string; wallets: SessionWallet[] }> {
  const audience = process.env.PARA_JWT_AUDIENCE;
  if (!audience) throw new Error("PARA_JWT_AUDIENCE is not set");
  jwks ??= createRemoteJWKSet(new URL(paraJwksUrl()), { timeoutDuration: 5_000 });
  try {
    const { payload } = await jwtVerify(token, jwks, { audience });
    const data = (payload as { data?: { userId?: unknown } }).data;
    const userId = typeof data?.userId === "string" ? data.userId : payload.sub;
    if (!userId) throw Object.assign(new Error("Session token has no user"), { code: "ERR_JWT_CLAIM_VALIDATION_FAILED" });
    return { userId, wallets: walletsFromClaims(data) };
  } catch (err) {
    if (sessionCheckFailure(err) === "unavailable") {
      console.error("Para session check could not run", err instanceof Error ? err.message : "unknown");
      throw Object.assign(new Error("Session check unavailable"), { name: "SessionCheckUnavailable" });
    }
    throw err;
  }
}
