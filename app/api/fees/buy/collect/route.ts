import { NextRequest, NextResponse } from "next/server";
import { collectBuyFeeFor } from "@/lib/fees/buy-fee-handler";
import { buyFeeConfigProblem, buyFeeDeps } from "@/lib/fees/buy-fee-server";
import { buildLimiter, guardRequest, readGuardConfig, type Limiter } from "@/lib/intents/guard";
import { verifyPrivyToken } from "@/lib/intents/privy-server";

export const runtime = "nodejs";
// The fee transaction and its receipt.
export const maxDuration = 60;

const RATE_LIMIT = { limit: 10, windowMs: 60_000 };
let limiter: Promise<Limiter> | undefined;

/** The app asks once it sees its buy order completed; the sweep is the backup. */
export async function POST(request: NextRequest) {
  const problem = buyFeeConfigProblem();
  if (problem) return NextResponse.json({ error: problem === "fees off" ? "Not found" : "Fees are not configured" }, { status: problem === "fees off" ? 404 : 503 });

  limiter ??= buildLimiter(RATE_LIMIT);
  const shared = await limiter;
  const caller = await guardRequest(request, {
    config: { ...readGuardConfig(), authRequired: true },
    verify: verifyPrivyToken,
    limiter: (key) => shared(`buy-fee-collect:${key}`),
  });
  if (caller instanceof Response) return caller;

  const deps = await buyFeeDeps();
  if (!deps) return NextResponse.json({ error: "Fees are not configured" }, { status: 503 });
  const result = await collectBuyFeeFor(await request.json().catch(() => null), caller.userId!, deps);
  return NextResponse.json(result.body, { status: result.status });
}
