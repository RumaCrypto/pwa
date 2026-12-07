import { NextRequest, NextResponse } from "next/server";
import { registerBuyFee } from "@/lib/fees/buy-fee-handler";
import { buyFeeConfigProblem, buyFeeDeps } from "@/lib/fees/buy-fee-server";
import { buildLimiter, guardRequest, readGuardConfig, type Limiter } from "@/lib/intents/guard";
import { verifyPrivyToken } from "@/lib/intents/privy-server";

export const runtime = "nodejs";

const RATE_LIMIT = { limit: 10, windowMs: 60_000 };
let limiter: Promise<Limiter> | undefined;

/** Saves a buy order's signed fee authorization, checked against the order on chain. */
export async function POST(request: NextRequest) {
  const problem = buyFeeConfigProblem();
  if (problem) return NextResponse.json({ error: problem === "fees off" ? "Not found" : "Fees are not configured" }, { status: problem === "fees off" ? 404 : 503 });

  limiter ??= buildLimiter(RATE_LIMIT);
  const shared = await limiter;
  const caller = await guardRequest(request, {
    config: { ...readGuardConfig(), authRequired: true },
    verify: verifyPrivyToken,
    limiter: (key) => shared(`buy-fee:${key}`),
  });
  if (caller instanceof Response) return caller;

  const deps = await buyFeeDeps();
  if (!deps) return NextResponse.json({ error: "Fees are not configured" }, { status: 503 });
  const result = await registerBuyFee(await request.json().catch(() => null), caller.userId!, deps);
  return NextResponse.json(result.body, { status: result.status });
}
