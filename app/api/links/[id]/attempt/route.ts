import { registerAttempt } from "@/lib/links/handler";
import { jsonOf, linkUserRoute } from "@/lib/links/server";

export const runtime = "nodejs";
// Checking an expired attempt on Base can take several seconds.
export const maxDuration = 60;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return linkUserRoute(
    request,
    async (deps, userId) => registerAttempt(id, await jsonOf(request), userId, deps),
    (limiters, userId) => limiters.attempt(userId),
  );
}
