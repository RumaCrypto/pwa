import { clientIp } from "@/lib/intents/guard";
import { verifyLink } from "@/lib/links/handler";
import { checkingFrom, jsonOf, linkRoute } from "@/lib/links/server";

export const runtime = "nodejs";
// Checking an attempt on Base can take several seconds.
export const maxDuration = 60;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ip = clientIp(request);
  return linkRoute(
    async (deps) => verifyLink(id, await jsonOf(request), checkingFrom(ip, deps)),
    (limiters) => limiters.check(ip),
  );
}
