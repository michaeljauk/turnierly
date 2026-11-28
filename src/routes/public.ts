import { Hono, type MiddlewareHandler } from "hono";
import { type AppEnv, jsonError, room, roomResponse, upgradeToRoom } from "../http";

/**
 * Public read API, v1: the snapshot of a public tournament and its live WebSocket. A draft
 * tournament does not exist here.
 */
export const publicApi = new Hono<AppEnv>();

const publicTournament: MiddlewareHandler<AppEnv> = async (c, next) => {
  const row = await c.env.DB.prepare(
    "SELECT id FROM tournaments WHERE slug = ? AND visibility = 'public'",
  )
    .bind(c.req.param("slug"))
    .first<{ id: string }>();
  if (!row) return jsonError(c, 404, "notFound", "no such tournament");
  c.set("tournamentId", row.id);
  return next();
};

/**
 * Polling fallback for clients without WebSocket. The ETag is the snapshot version, so an
 * unchanged tournament answers 304 without a body.
 */
publicApi.get("/tournaments/:slug", publicTournament, async (c) => {
  const match = /^(?:W\/)?"v(\d+)"$/.exec(c.req.header("if-none-match") ?? "");
  const known = match ? Number(match[1]) : undefined;
  const result = await room(c.env, c.get("tournamentId")).publicSnapshot(known);
  return roomResponse(result, {
    ...(result.version === undefined ? {} : { ETag: `"v${result.version}"` }),
    "Cache-Control": "no-cache",
    "Access-Control-Allow-Origin": "*",
  });
});

publicApi.get("/tournaments/:slug/ws", publicTournament, (c) =>
  upgradeToRoom(c, c.get("tournamentId"), { role: "public" }),
);
