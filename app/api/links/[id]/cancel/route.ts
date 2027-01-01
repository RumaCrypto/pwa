import { cancelLink } from "@/lib/links/handler";
import { linkUserRoute } from "@/lib/links/server";

export const runtime = "nodejs";
// Checking an attempt on Base can take several seconds.
export const maxDuration = 60;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return linkUserRoute(
    request,
    (deps, userId) => cancelLink(id, userId, deps),
    (limiters, userId) => limiters.cancel(userId),
  );
}
