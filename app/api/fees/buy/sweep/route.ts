import { NextRequest, NextResponse } from "next/server";
import { sweepBuyFees } from "@/lib/fees/buy-fee-handler";
import { buyFeeConfigProblem, buyFeeDeps } from "@/lib/fees/buy-fee-server";

export const runtime = "nodejs";
export const maxDuration = 300;

/** Scheduled by QStash (Bearer CRON_SECRET): collects every completed buy order's fee the app did not. */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (buyFeeConfigProblem()) return NextResponse.json({ collected: 0 });

  const deps = await buyFeeDeps();
  if (!deps) return NextResponse.json({ error: "Fees are not configured" }, { status: 503 });
  return NextResponse.json({ collected: await sweepBuyFees(deps) });
}
