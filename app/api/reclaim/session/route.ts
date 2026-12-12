import { NextRequest, NextResponse } from "next/server";
import { DEFAULT_RECLAIM_PROVIDER_IDS } from "@p2pdotme/sdk/zkkyc";

import { buildLimiter, guardRequest, readGuardConfig, type Limiter } from "@/lib/intents/guard";
import { createReclaimSession, type MintParams } from "@/lib/limits/reclaim-session";

export const runtime = "nodejs";

let limiter: Limiter | null | undefined;

async function mint({ platform, address, message, locale }: MintParams): Promise<string> {
  const { ReclaimProofRequest } = await import("@reclaimprotocol/js-sdk");
  const request = await ReclaimProofRequest.init(
    process.env.RECLAIM_APP_ID!,
    process.env.RECLAIM_APP_SECRET!,
    DEFAULT_RECLAIM_PROVIDER_IDS[platform],
    { preferredLocale: locale }
  );
  request.setContext(address, message);
  return request.toJsonString();
}

/** A Reclaim proof request for connecting a social account, signed with our app secret. */
export async function POST(request: NextRequest) {
  if (!process.env.RECLAIM_APP_ID || !process.env.RECLAIM_APP_SECRET) {
    return NextResponse.json({ error: "Social verification is not configured" }, { status: 503 });
  }

  // Same session check and limits as the intents routes: each session spends our Reclaim quota.
  const config = readGuardConfig();
  if (config.authRequired && (!process.env.PRIVY_APP_SECRET || !process.env.NEXT_PUBLIC_PRIVY_APP_ID)) {
    return NextResponse.json({ error: "Session check is not configured" }, { status: 503 });
  }
  if (limiter === undefined) limiter = config.rateLimit ? await buildLimiter(config.rateLimit) : null;
  const shared = limiter;

  const { verifyPrivyToken, userOwnsWallet } = await import("@/lib/intents/privy-server");
  const caller = await guardRequest(request, {
    config,
    verify: verifyPrivyToken,
    limiter: shared ? (key) => shared(`reclaim:${key}`) : null,
  });
  if (caller instanceof Response) return caller;

  const body: unknown = await request.json().catch(() => null);
  const result = await createReclaimSession(body, caller.userId, {
    mint,
    ownsWallet: config.authRequired ? userOwnsWallet : null,
  });
  return NextResponse.json(result.body, { status: result.status });
}
