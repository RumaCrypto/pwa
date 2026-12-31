import { clientIp } from "@/lib/intents/guard";
import { verifyLink } from "@/lib/links/handler";
import { jsonOf, linkRoute } from "@/lib/links/server";

export const runtime = "nodejs";
// Checking an attempt on Base can take several seconds.
export const maxDuration = 60;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return linkRoute(
    async (deps) => verifyLink(id, await jsonOf(request), deps),
    (limiters) => limiters.check(clientIp(request)),
  );
}
