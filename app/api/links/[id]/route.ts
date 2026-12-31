import { clientIp } from "@/lib/intents/guard";
import { readLink } from "@/lib/links/handler";
import { linkRoute } from "@/lib/links/server";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const opening = new URL(request.url).searchParams.has("opening");
  return linkRoute(
    (deps) => readLink(id, deps, opening),
    (limiters) => limiters.read(id, clientIp(request)),
  );
}
