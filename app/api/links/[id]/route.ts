import { readLink } from "@/lib/links/handler";
import { ipOf, linkRoute } from "@/lib/links/server";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return linkRoute(
    (deps) => readLink(id, deps),
    (limiters) => limiters.read(id, ipOf(request)),
  );
}
