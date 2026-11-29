import { NextRequest, NextResponse } from "next/server";
import { DEFAULT_SETTLEMENT_NETWORK } from "@/constants/blockchain";
import { FLAGS } from "@/lib/flags";
import { allowedTargets } from "@/lib/gas/pimlico/policy";
import { handleAaRpc } from "@/lib/gas/pimlico/proxy-handler";
import { buildLimiter, guardRequest, readGuardConfig, type Limiter } from "@/lib/intents/guard";
import { userOwnsWallet, verifyPrivyToken } from "@/lib/intents/privy-server";

export const runtime = "nodejs";

/** One sponsored transaction takes several calls (estimate, stub, data, send, receipt polls). */
const RATE_LIMIT = { limit: 30, windowMs: 60_000 };
const FORWARD_TIMEOUT_MS = 20_000;

let limiter: Promise<Limiter> | undefined;

/**
 * Ruma's bundler and paymaster endpoint: the client's account-abstraction
 * calls come here, are checked (see handleAaRpc) and go on to Pimlico with
 * Ruma's API key and sponsorship policy, neither of which reaches the browser.
 */
export async function POST(request: NextRequest) {
  // With the feature off the route should not exist, not just be unlinked.
  if (!FLAGS.gasPimlico) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const apiKey = process.env.PIMLICO_API_KEY;
  const policyId = process.env.PIMLICO_SPONSORSHIP_POLICY_ID;
  if (!apiKey || !policyId || !process.env.PRIVY_APP_SECRET || !process.env.NEXT_PUBLIC_PRIVY_APP_ID) {
    return NextResponse.json({ error: "Pimlico is not configured" }, { status: 503 });
  }

  limiter ??= buildLimiter(RATE_LIMIT);
  const shared = await limiter;
  // This route spends Ruma's sponsorship budget, so it always needs a session.
  const caller = await guardRequest(request, {
    config: { ...readGuardConfig(), authRequired: true },
    verify: verifyPrivyToken,
    limiter: (key) => shared(`aa-rpc:${key}`),
  });
  if (caller instanceof Response) return caller;

  const pimlicoUrl = `https://api.pimlico.io/v2/${DEFAULT_SETTLEMENT_NETWORK.id}/rpc?apikey=${apiKey}`;
  const body: unknown = await request.json().catch(() => null);
  const response = await handleAaRpc(body, caller.userId!, {
    targets: allowedTargets(),
    policyId,
    ownsWallet: userOwnsWallet,
    forward: async (rpc) => {
      const upstream = await fetch(pimlicoUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(rpc),
        signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
      });
      return upstream.json();
    },
  });
  return NextResponse.json(response);
}
