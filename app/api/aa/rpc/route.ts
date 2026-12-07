import { NextRequest, NextResponse } from "next/server";
import { DEFAULT_SETTLEMENT_NETWORK } from "@/constants/blockchain";
import { FLAGS } from "@/lib/flags";
import { getFreeOpsStore, readFreeSponsoredOps } from "@/lib/gas/pimlico/gas-mode";
import { allowedTargets, diamondAddress } from "@/lib/gas/pimlico/policy";
import { handleAaRpc } from "@/lib/gas/pimlico/proxy-handler";
import { buildLimiter, guardRequest, readGuardConfig, type Limiter } from "@/lib/intents/guard";
import { userOwnsEmbeddedWallet, verifyPrivyToken } from "@/lib/intents/privy-server";
import { USDC_ADDRESS_BASE } from "@/lib/usdc";
import { baseClient } from "@/lib/viem";

export const runtime = "nodejs";
// Above the 20 s forward timeout plus the session and chain reads.
export const maxDuration = 30;

/** Receipts aside, an operation paid in USDC makes about 8-9 calls here, and a whole sell flow about 16. */
const RATE_LIMIT = { limit: 60, windowMs: 60_000 };
/** Receipt polling has its own budget: a rate-limited poll must never make a sent op look failed. */
const RECEIPT_RATE_LIMIT = { limit: 120, windowMs: 60_000 };
const RECEIPT_METHODS = new Set(["eth_getUserOperationReceipt", "eth_getUserOperationByHash"]);
const FORWARD_TIMEOUT_MS = 20_000;

let limiter: Promise<Limiter> | undefined;
let receiptLimiter: Promise<Limiter> | undefined;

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

  const freeOps = await getFreeOpsStore();
  console.log("freeOps count: ", freeOps);
  if (!freeOps) return NextResponse.json({ error: "No Pimlico free ops" }, { status: 503 });

  const body: unknown = await request.json().catch(() => null);
  const polling = RECEIPT_METHODS.has((body as { method?: unknown } | null)?.method as string);

  limiter ??= buildLimiter(RATE_LIMIT);
  receiptLimiter ??= buildLimiter(RECEIPT_RATE_LIMIT);
  const shared = await (polling ? receiptLimiter : limiter);
  // This route spends Ruma's sponsorship budget, so it always needs a session.
  const caller = await guardRequest(request, {
    config: { ...readGuardConfig(), authRequired: true },
    verify: verifyPrivyToken,
    limiter: (key) => shared(`${polling ? "aa-receipt" : "aa-rpc"}:${key}`),
  });
  if (caller instanceof Response) return caller;

  const pimlicoUrl = `https://api.pimlico.io/v2/${DEFAULT_SETTLEMENT_NETWORK.id}/rpc?apikey=${apiKey}`;
  const response = await handleAaRpc(body, caller.userId!, {
    targets: allowedTargets(),
    diamond: diamondAddress(),
    policyId,
    freeOps,
    freeOpsLimit: readFreeSponsoredOps(),
    token: USDC_ADDRESS_BASE,
    ownsWallet: userOwnsEmbeddedWallet,
    getCode: (address) => baseClient.getCode({ address }),
    getNonce: (address) => baseClient.getTransactionCount({ address }),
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
  // Refusals answer 200 with a JSON-RPC error; log them so a failed send can be traced.
  const failure = (response as { error?: { code?: unknown; message?: unknown } } | null)?.error;
  if (failure) console.warn(`[aa-rpc] ${String((body as { method?: unknown } | null)?.method)} → ${String(failure.code)} ${String(failure.message).slice(0, 300)}`);
  return NextResponse.json(response);
}
