import { createLink, listLinks } from "@/lib/links/handler";
import { jsonOf, linkUserRoute } from "@/lib/links/server";

export const runtime = "nodejs";

export const POST = (request: Request) =>
  linkUserRoute(
    request,
    async (deps, userId) => createLink(await jsonOf(request), userId, deps),
    (limiters, userId) => limiters.create(userId),
  );

export const GET = (request: Request) =>
  linkUserRoute(
    request,
    (deps, userId) => listLinks(userId, deps),
    (limiters, userId) => limiters.list(userId),
  );
